// Blake Global Persistent Store (Works offline/cPanel via localStorage + optional Supabase)
window.BlakeStore = (function () {
  const DB_KEY = "blake_global_db_v2";
  const USER_KEY = "blake_global_user_v1";
  const CART_KEY = "blake_global_cart_v1";
  const ADMIN_KEY = "blake_global_admin_v1";

  try {
    localStorage.removeItem("blake_global_db_v1");
  } catch {}

  function seedDb() {
    const prods = JSON.parse(JSON.stringify(window.BLAKE_DATA.INITIAL_PRODUCTS));
    return {
      products: prods,
      users: [],
      orders: [],
      tickets: [],
      notifications: [],
      settings: JSON.parse(JSON.stringify(window.BLAKE_DATA.DEFAULT_SETTINGS))
    };
  }

  function getDb() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (raw) {
        const db = JSON.parse(raw);
        // Keep the two published supply labels in sync for existing visitors
        // whose browser already has an older catalogue saved in localStorage.
        const currentSupplyLabels = {
          "vb-002": "2 months supply",
          "vb-006": "2–3 months supply"
        };
        let changed = false;
        if (Array.isArray(db.products)) {
          db.products.forEach((product) => {
            const latestLabel = currentSupplyLabels[product.id];
            if (latestLabel && product.supplyLength !== latestLabel) {
              product.supplyLength = latestLabel;
              changed = true;
            }
          });
        }
        if (changed) localStorage.setItem(DB_KEY, JSON.stringify(db));
        return db;
      }
    } catch {}
    const seeded = seedDb();
    localStorage.setItem(DB_KEY, JSON.stringify(seeded));
    return seeded;
  }

  function saveDb(db) {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  }

  function getUser() {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function signInGoogle(email, fullName) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanName = String(fullName || "").trim() || cleanEmail.split("@")[0];
    const now = new Date().toISOString();
    const db = getDb();
    let existing = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (existing) {
      existing.fullName = cleanName || existing.fullName;
      existing.lastLoginAt = now;
    } else {
      existing = {
        id: "usr-" + Date.now(),
        email: cleanEmail,
        fullName: cleanName,
        registeredAt: now,
        lastLoginAt: now
      };
      db.users.unshift(existing);
    }
    saveDb(db);
    localStorage.setItem(USER_KEY, JSON.stringify(existing));
    return existing;
  }

  function signOutGoogle() {
    localStorage.removeItem(USER_KEY);
    const sb = getSupabaseClient();
    if (sb) sb.auth.signOut().catch((error) => console.warn("Supabase sign-out failed:", error));
  }

  function getCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveCart(cart) {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
  }

  // Reconcile saved cart prices with the latest catalogue values from Supabase.
  // Returns changes so checkout can ask the customer to review the new total.
  function refreshCartPrices() {
    const cart = getCart();
    const products = new Map(getDb().products.map((product) => [product.id, product]));
    const changes = [];
    const unavailable = [];
    const refreshed = cart.map((item) => {
      const product = products.get(item.productId);
      if (!product || product.isActive === false) {
        unavailable.push(item.name || item.productId);
        return item;
      }
      const latestPrice = Number(product.sellingPrice);
      if (!Number.isFinite(latestPrice) || latestPrice < 0) {
        unavailable.push(item.name || item.productId);
        return item;
      }
      const previousPrice = Number(item.unitPrice);
      if (previousPrice !== latestPrice) {
        changes.push({
          productId: item.productId,
          name: product.name || item.name,
          oldPrice: previousPrice,
          newPrice: latestPrice
        });
      }
      return {
        ...item,
        name: product.name || item.name,
        sku: product.sku || item.sku,
        unitPrice: latestPrice
      };
    });
    saveCart(refreshed);
    return { cart: refreshed, changes, unavailable };
  }

  function addToCart(product, qty) {
    if (isAdminLoggedIn()) {
      return { error: "Admin accounts are not allowed to add products to the cart or place orders. Please use a customer account." };
    }
    if (!product || product.stockQuantity <= 0) {
      return { error: "Out of Stock: This medicine is currently unavailable." };
    }
    const cart = getCart();
    const existing = cart.find((i) => i.productId === product.id);
    if (existing) {
      if (existing.quantity + (qty || 1) > product.stockQuantity) {
        return { error: "Only " + product.stockQuantity + " units available in stock." };
      }
      existing.quantity = existing.quantity + (qty || 1);
    } else {
      cart.push({
        productId: product.id,
        slug: product.slug,
        sku: product.sku,
        name: product.name,
        category: product.category,
        imageUrl: product.imageUrl,
        unitPrice: product.sellingPrice,
        quantity: Math.min(product.stockQuantity, qty || 1)
      });
    }
    saveCart(cart);
    return { cart };
  }

  function updateCartQty(productId, qty) {
    let cart = getCart();
    if (qty <= 0) {
      cart = cart.filter((i) => i.productId !== productId);
    } else {
      cart = cart.map((i) => (i.productId === productId ? { ...i, quantity: qty } : i));
    }
    saveCart(cart);
    return cart;
  }

  function clearCart() {
    localStorage.removeItem(CART_KEY);
  }

  function getProducts() {
    return getDb().products.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  }

  function updateProduct(id, patch) {
    const db = getDb();
    const idx = db.products.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    db.products[idx] = { ...db.products[idx], ...patch };
    saveDb(db);
    return db.products[idx];
  }

  function createOrder(payload) {
    const user = getUser();
    if (!user) return { error: "Please sign in with Google first." };
    if (payload.paymentMethod === "card_pending") {
      return { error: "Card Payment is in the Pending Zone (Coming Soon)." };
    }
    const cart = getCart();
    if (!cart.length) return { error: "Your cart is empty." };

    const db = getDb();
    const items = [];
    for (const c of cart) {
      const prod = db.products.find((p) => p.id === c.productId);
      if (!prod || prod.stockQuantity <= 0) {
        return { error: "Out of Stock: " + c.name + " is currently out of stock." };
      }
      if (prod.stockQuantity < c.quantity) {
        return { error: "Insufficient stock for " + c.name + " (only " + prod.stockQuantity + " available)." };
      }
      prod.stockQuantity -= c.quantity;
      items.push({
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        quantity: c.quantity,
        unitPrice: prod.sellingPrice,
        unitCost: prod.costPrice,
        lineTotal: prod.sellingPrice * c.quantity,
        lineProfit: (prod.sellingPrice - prod.costPrice) * c.quantity
      });
    }

    const totalAmount = items.reduce((s, i) => s + i.lineTotal, 0);
    const orderNumber = "BG-2026-" + Math.floor(1000 + Math.random() * 9000);
    const now = new Date().toISOString();

    const order = {
      id: "ord-" + Date.now(),
      orderNumber,
      userEmail: user.email,
      customerName: payload.customerName,
      phone: payload.phone,
      shippingAddress: payload.shippingAddress,
      city: payload.city,
      notes: payload.notes || "",
      paymentMethod: payload.paymentMethod,
      paymentSlipDataUrl: payload.paymentSlipDataUrl || "",
      bankReference: payload.bankReference || "",
      status: "pending_review",
      courierName: "",
      courierTrackingId: "",
      items,
      totalAmount,
      createdAt: now
    };
    db.orders.unshift(order);

    const uIdx = db.users.findIndex((u) => u.email.toLowerCase() === user.email.toLowerCase());
    if (uIdx >= 0) {
      db.users[uIdx].phone = payload.phone;
      db.users[uIdx].defaultAddress = payload.shippingAddress + ", " + payload.city;
    }

    db.notifications.unshift({
      id: "notif-" + Date.now(),
      userEmail: user.email,
      title: "Order " + orderNumber + " Placed!",
      message: "Your order is awaiting Admin verification & courier tracking assignment.",
      link: "dashboard.html",
      isRead: false,
      createdAt: now
    });

    saveDb(db);
    clearCart();
    return { order };
  }

  function updateOrderStatus(orderId, patch) {
    const db = getDb();
    const idx = db.orders.findIndex((o) => o.id === orderId);
    if (idx === -1) return null;
    const prev = db.orders[idx];

    if (patch.status === "rejected" && prev.status !== "rejected") {
      for (const item of prev.items) {
        const p = db.products.find((pr) => pr.id === item.productId);
        if (p) p.stockQuantity += item.quantity;
      }
    }

    db.orders[idx] = { ...prev, ...patch };
    const now = new Date().toISOString();

    if (patch.status === "approved" || patch.status === "dispatched") {
      db.notifications.unshift({
        id: "notif-" + Date.now(),
        userEmail: prev.userEmail,
        title: "Order " + prev.orderNumber + " Approved!",
        message: db.orders[idx].courierTrackingId
          ? "Courier ID: " + db.orders[idx].courierTrackingId + " (" + (db.orders[idx].courierName || "Courier") + "). Click Track My Package!"
          : "Your order is approved for dispatch.",
        link: "dashboard.html",
        isRead: false,
        createdAt: now
      });
    } else if (patch.status === "rejected") {
      db.notifications.unshift({
        id: "notif-" + Date.now(),
        userEmail: prev.userEmail,
        title: "Order " + prev.orderNumber + " Rejected",
        message: patch.rejectionReason || "Order verification failed.",
        link: "dashboard.html",
        isRead: false,
        createdAt: now
      });
    }

    saveDb(db);
    return db.orders[idx];
  }

  function createTicket({ subject, category, orderNumber, priority, message }) {
    const user = getUser();
    if (!user || isAdminLoggedIn()) return null;
    const db = getDb();
    const now = new Date().toISOString();
    const ticket = {
      id: "tkt-" + Date.now(),
      ticketNumber: "TKT-2026-" + Math.floor(10 + Math.random() * 89),
      userEmail: user.email,
      subject,
      category,
      orderNumber: orderNumber || "",
      priority: priority || "medium",
      status: "open",
      createdAt: now,
      updatedAt: now,
      messages: [
        { senderRole: "user", senderEmail: user.email, message, createdAt: now }
      ]
    };
    db.tickets.unshift(ticket);
    saveDb(db);
    return ticket;
  }

  function replyTicket(ticketId, { senderRole, senderEmail, message, status }) {
    const db = getDb();
    const idx = db.tickets.findIndex((t) => t.id === ticketId);
    if (idx === -1) return null;
    const now = new Date().toISOString();
    if (message && message.trim()) {
      db.tickets[idx].messages.push({
        senderRole,
        senderEmail,
        message: message.trim(),
        createdAt: now
      });
    }
    if (status) db.tickets[idx].status = status;
    else if (senderRole === "admin" && db.tickets[idx].status === "open") {
      db.tickets[idx].status = "in_progress";
    }
    db.tickets[idx].updatedAt = now;

    if (senderRole === "admin") {
      db.notifications.unshift({
        id: "notif-" + Date.now(),
        userEmail: db.tickets[idx].userEmail,
        title: "Support Reply on " + db.tickets[idx].ticketNumber,
        message: (message || "Ticket status updated to " + db.tickets[idx].status).slice(0, 120),
        link: "dashboard.html?tab=tickets",
        isRead: false,
        createdAt: now
      });
    }
    saveDb(db);
    return db.tickets[idx];
  }

  function getUserNotifications() {
    const user = getUser();
    if (!user) return [];
    return getDb().notifications.filter(
      (n) => n.userEmail.toLowerCase() === user.email.toLowerCase()
    );
  }

  function markNotificationsRead(id) {
    const user = getUser();
    if (!user) return;
    const db = getDb();
    db.notifications = db.notifications.map((n) => {
      if (n.userEmail.toLowerCase() !== user.email.toLowerCase()) return n;
      if (id && n.id !== id) return n;
      return { ...n, isRead: true };
    });
    saveDb(db);
  }

  function getSettings() {
    return getDb().settings || window.BLAKE_DATA.DEFAULT_SETTINGS;
  }

  function saveSettings(next) {
    const db = getDb();
    db.settings = { ...db.settings, ...next };
    saveDb(db);
    return db.settings;
  }

  function buildCourierUrl(courierName, trackingId) {
    const settings = getSettings();
    const matched =
      settings.couriers.find((c) => c.name.toLowerCase() === (courierName || "").toLowerCase()) ||
      settings.couriers.find((c) => c.id === settings.defaultCourierId) ||
      settings.couriers[0];
    if (!matched) return "https://domex.lk/";
    const clean = encodeURIComponent((trackingId || "").trim());
    return matched.trackingUrlTemplate.replace("{tracking_id}", clean);
  }

  let supabaseClient = null;
  let nativeAuthListenersReady = false;
  let nativeSessionRestoreStarted = false;
  let lastNativeAuthEvent = "not-seen";
  let nativeAppUrlListenerReady = null;
  let lastNativeCallbackEvent = "not-seen";
  const NATIVE_AUTH_REDIRECT = "com.blakeglobal.app://auth/callback";
  // Match the Supabase project's default storage key explicitly.
  const SUPABASE_AUTH_STORAGE_KEY = "sb-cxsmuwfqwhtudwsdvhcg-auth-token";

  const nativePluginCache = Object.create(null);

  function getBlakeNativePlugin(name) {
    const cap = window.Capacitor;
    if (!cap?.isNativePlatform?.()) return null;
    if (nativePluginCache[name]) return nativePluginCache[name];
    // Reuse one Capacitor 7 proxy per native plugin. The website is loaded
    // remotely (server.url), so resolve the native bridge lazily and cache it.
    const plugin = cap.Plugins?.[name] ||
      (typeof cap.registerPlugin === "function" ? cap.registerPlugin(name) : null);
    if (plugin) nativePluginCache[name] = plugin;
    return plugin;
  }

  function isBlakeNativeApp() {
    return !!window.Capacitor?.isNativePlatform?.();
  }

  // Android auth storage is native and independent of the WebView website origin.
  // The website can execute before Capacitor finishes exposing the native bridge.
  // Keep one adaptive adapter for both web and Android, and wait for the bridge
  // on APK launches so Supabase never permanently binds itself to WebView-only storage.
  function isBlakeAndroidShell() {
    const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";
    return isBlakeNativeApp() || /BlakeGlobalAPKDiag\/1/.test(userAgent);
  }

  async function waitForNativePreferences() {
    if (!isBlakeAndroidShell()) return null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (isBlakeNativeApp()) {
        const preferences = getBlakeNativePlugin("Preferences");
        if (preferences) return preferences;
      }
      if (attempt < 99) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return isBlakeNativeApp() ? getBlakeNativePlugin("Preferences") : null;
  }

  function getNativeAuthStorage() {
    return {
      async getItem(key) {
        // Android Preferences is the durable source of truth for the native app.
        // Read it before WebView localStorage, which can contain an older token
        // after Android recreates the WebView or clears its website data.
        if (isBlakeAndroidShell()) {
          const preferences = await waitForNativePreferences();
          if (preferences) {
            let lastError = null;
            // The live website can start before the Capacitor bridge is ready.
            // Retry transient bridge-not-ready errors instead of returning an
            // empty session during Supabase's one-time client initialization.
            for (let attempt = 0; attempt < 20; attempt += 1) {
              try {
                const stored = await preferences.get({ key });
                if (stored?.value != null && stored.value !== "") {
                  try { window.localStorage.setItem(key, stored.value); } catch {}
                  return stored.value;
                }
                break;
              } catch (error) {
                lastError = error;
                if (attempt < 19) {
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
              }
            }
            if (lastError) {
              console.warn("Blake Global: native session storage read failed after retries.", lastError);
            }
          }
        }

        // Compatibility fallback for sessions created by older APK builds.
        try {
          return window.localStorage.getItem(key);
        } catch (error) {
          console.warn("Blake Global: WebView session read failed.", error);
          return null;
        }
      },
      async setItem(key, value) {
        const cleanValue = String(value);
        let localSaved = false;
        try {
          window.localStorage.setItem(key, cleanValue);
          localSaved = true;
        } catch (error) {
          console.warn("Blake Global: WebView session write failed.", error);
        }

        if (isBlakeAndroidShell()) {
          const preferences = await waitForNativePreferences();
          if (!preferences) {
            throw new Error("Blake Global could not initialize Android Preferences storage. Please close and reopen the app, then sign in again.");
          }
          {
            let lastError = null;
            for (let attempt = 0; attempt < 20; attempt += 1) {
              try {
                await preferences.set({ key, value: cleanValue });
                return;
              } catch (error) {
                lastError = error;
                if (attempt < 19) {
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
              }
            }
            console.error("Blake Global: durable Android session write failed.", lastError);
            throw new Error("Blake Global could not securely save the Android sign-in session. Please try signing in again.");
          }
        }

        if (!localSaved) {
          throw new Error("Blake Global could not save the sign-in session on this device.");
        }
      },
      async removeItem(key) {
        if (isBlakeAndroidShell()) {
          const preferences = await waitForNativePreferences();
          if (preferences) {
            try { await preferences.remove({ key }); }
            catch (error) { console.warn("Blake Global: native session storage cleanup failed.", error); }
          }
        }
        try { window.localStorage.removeItem(key); } catch {}
      }
    };
  }
  async function finishNativeGoogleSignIn(callbackUrl, sb) {
    if (!callbackUrl || !callbackUrl.startsWith(NATIVE_AUTH_REDIRECT)) return false;
    lastNativeCallbackEvent = "callback-processing";
    try {
      const callback = new URL(callbackUrl);
      const code = callback.searchParams.get("code");
      if (code) {
        lastNativeCallbackEvent = "code-exchange-started";
        const { error } = await sb.auth.exchangeCodeForSession(code);
        if (error) throw error;
        lastNativeCallbackEvent = "code-exchange-complete";
      } else {
        const tokens = new URLSearchParams(callback.hash.replace(/^#/, ""));
        const access_token = tokens.get("access_token");
        const refresh_token = tokens.get("refresh_token");
        if (!access_token || !refresh_token) {
          throw new Error("Google sign-in callback did not contain a valid session.");
        }
        const { error } = await sb.auth.setSession({ access_token, refresh_token });
        if (error) throw error;
      }

      const { data, error } = await sb.auth.getUser();
      if (error) throw error;
      if (data?.user?.email) {
        const meta = data.user.user_metadata || {};
        signInGoogle(data.user.email, meta.full_name || meta.name || "");
      }
      try { await getBlakeNativePlugin("Browser")?.close(); } catch {}
      window.location.reload();
      return true;
    } catch (error) {
      console.error("Blake Global native Google callback failed:", error);
      try { await getBlakeNativePlugin("Browser")?.close(); } catch {}
      alert("Google Sign-In could not be completed: " + (error?.message || "Unknown authentication error") + ". Please try again.");
      return false;
    }
  }

  async function ensureNativeAppUrlListener(sb) {
    if (!isBlakeNativeApp()) return true;
    if (nativeAppUrlListenerReady) {
      const ready = await nativeAppUrlListenerReady;
      if (ready) return true;
      nativeAppUrlListenerReady = null;
    }

    // Capacitor's remote WebView can become interactive just before native
    // plugin proxies are fully registered. Retry registration instead of
    // failing the first Google Sign-In tap.
    if (!nativeAppUrlListenerReady) {
      nativeAppUrlListenerReady = (async () => {
        let lastError = null;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          const app = getBlakeNativePlugin("App");
          if (app && typeof app.addListener === "function") {
            try {
              await app.addListener("appUrlOpen", ({ url }) => {
                lastNativeCallbackEvent = url?.startsWith(NATIVE_AUTH_REDIRECT)
                  ? "app-url-open:matched" : "app-url-open:unmatched";
                finishNativeGoogleSignIn(url, sb);
              });
              lastNativeCallbackEvent = "listener-ready";
              return true;
            } catch (error) {
              lastError = error;
              lastNativeCallbackEvent = "listener-registration-retrying";
            }
          } else {
            lastNativeCallbackEvent = "app-plugin-waiting";
          }
          if (attempt < 29) await new Promise((resolve) => setTimeout(resolve, 150));
        }
        nativeAppUrlListenerReady = null;
        lastNativeCallbackEvent = "listener-registration-failed";
        throw new Error(
          "Android sign-in callback listener is not ready. " +
          (lastError?.message || "The App plugin did not become available. Please close and reopen the app.")
        );
      })();
    }

    await nativeAppUrlListenerReady;
    const app = getBlakeNativePlugin("App");
    try {
      const launch = await app?.getLaunchUrl?.();
      if (launch?.url) {
        lastNativeCallbackEvent = launch.url.startsWith(NATIVE_AUTH_REDIRECT)
          ? "launch-url:matched" : "launch-url:unmatched";
        await finishNativeGoogleSignIn(launch.url, sb);
      }
    } catch (error) {
      lastNativeCallbackEvent = "launch-url-check-failed";
      console.warn("Blake Global: launch URL check failed.", error);
    }
    return true;
  }

  function setupNativeAuthListeners(sb) {
    if (!isBlakeNativeApp() || nativeAuthListenersReady) return;
    nativeAuthListenersReady = true;

    // Supabase emits INITIAL_SESSION only after it has hydrated the persisted
    // session from localStorage. Keep the app's customer-profile cache in sync
    // with every real Supabase auth event, including cold app launches.
    sb.auth.onAuthStateChange((event, session) => {
      lastNativeAuthEvent = event + (session?.user ? ":session" : ":no-session");
      const user = session?.user;
      if (user?.email) {
        const meta = user.user_metadata || {};
        signInGoogle(user.email, meta.full_name || meta.name || "");
        if (event === "INITIAL_SESSION" || event === "SIGNED_IN" ||
            event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
          window.dispatchEvent(new Event("blake-auth-session-restored"));
          window.BlakeUI?.renderHeaderFooter?.();
        }
      } else if (event === "INITIAL_SESSION" || event === "SIGNED_OUT") {
        // Do not leave a stale customer profile visible after the actual
        // Supabase session has been cleared or cannot be restored.
        localStorage.removeItem(USER_KEY);
        window.BlakeUI?.renderHeaderFooter?.();
      }
    });

    // Register the deep-link listener lazily when the Capacitor bridge is
    // actually available. The remote website can create the Supabase client
    // before Capacitor has finished exposing its App plugin.
    ensureNativeAppUrlListener(sb).catch((error) => {
      console.warn("Blake Global: deferred app URL listener registration failed.", error);
    });
  }


  // Safe, temporary diagnostics: expose only booleans and event labels, never credentials.
  async function getAuthDiagnostics() {
    try { await window.BlakeSupabaseReady; } catch {}
    const native = isBlakeNativeApp();
    const preferences = native ? getBlakeNativePlugin("Preferences") : null;
    const browser = native ? getBlakeNativePlugin("Browser") : null;
    const app = native ? getBlakeNativePlugin("App") : null;
    const sb = getSupabaseClient();
    let storageKey = "";
    let localKeyPresent = false;
    let nativeKeyPresent = null;
    let sessionPresent = false;
    let userPresent = false;
    let sessionError = false;
    let userError = false;
    try {
      storageKey = sb?.auth?.storageKey || SUPABASE_AUTH_STORAGE_KEY;
      if (storageKey) localKeyPresent = !!localStorage.getItem(storageKey);
    } catch {}
    if (native && preferences && storageKey) {
      try {
        const item = await preferences.get({ key: storageKey });
        nativeKeyPresent = item?.value != null && item.value !== "";
      } catch {
        nativeKeyPresent = "read-error";
      }
    } else if (native) {
      nativeKeyPresent = "plugin-unavailable";
    }
    if (sb) {
      try {
        const result = await sb.auth.getSession();
        sessionPresent = !!result?.data?.session;
        sessionError = !!result?.error;
      } catch { sessionError = true; }
      try {
        const result = await sb.auth.getUser();
        userPresent = !!result?.data?.user;
        userError = !!result?.error;
      } catch { userError = true; }
    }
    return {
      native,
      supabaseLibraryAvailable: !!window.supabase?.createClient,
      supabaseClientAvailable: !!sb,
      preferencesPlugin: !!preferences,
      browserPlugin: !!browser,
      appPlugin: !!app,
      storageKeyKnown: !!storageKey,
      localStorageSessionPresent: localKeyPresent,
      nativePreferencesSessionPresent: nativeKeyPresent,
      getSessionHasSession: sessionPresent,
      getSessionError: sessionError,
      getUserHasUser: userPresent,
      getUserError: userError,
      lastAuthEvent: lastNativeAuthEvent,
      nativeCallbackEvent: lastNativeCallbackEvent
    };
  }

  function getSupabaseClient() {
    if (supabaseClient) return supabaseClient;
    const cfg = window.BLAKE_CONFIG || {};
    if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase?.createClient) {
      supabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: {
          storage: getNativeAuthStorage(),
          storageKey: SUPABASE_AUTH_STORAGE_KEY,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: !isBlakeNativeApp(),
          flowType: "pkce"
        }
      });
      setupNativeAuthListeners(supabaseClient);
    }
    return supabaseClient;
  }

  async function syncSupabaseSession() {
    try { await window.BlakeSupabaseReady; } catch (error) {
      console.warn("Blake Global: Supabase library could not be loaded.", error);
      return null;
    }
    const sb = getSupabaseClient();
    if (!sb) return null;
    try {
      // getSession() restores the cached refresh/access tokens without requiring
      // an immediate network request, which is important on Android cold start.
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      const user = data?.session?.user;
      if (user?.email) {
        const meta = user.user_metadata || {};
        const restored = signInGoogle(user.email, meta.full_name || meta.name || "");
        sb.auth.getUser().catch((authError) =>
          console.warn("Blake Global: background session validation failed.", authError)
        );
        return restored;
      }
    } catch (error) {
      console.warn("Blake Global: saved Supabase session restore failed.", error);
    }
    return null;
  }

  async function signInWithSupabaseGoogle() {
    try { await window.BlakeSupabaseReady; } catch (error) {
      throw new Error("Google Sign-In could not load the Supabase library. Please check your internet connection and try again.");
    }
    const sb = getSupabaseClient();
    if (!sb) {
      throw new Error("Supabase client is unavailable. Check the Supabase URL, publishable key, and Supabase JS connection.");
    }

    if (isBlakeNativeApp()) {
      // Ensure the deep-link listener, including late Capacitor bridge startup,
      // is ready before opening the external OAuth browser.
      await ensureNativeAppUrlListener(sb);
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: NATIVE_AUTH_REDIRECT,
          skipBrowserRedirect: true
        }
      });
      if (error) throw error;
      if (!data?.url) throw new Error("Google did not return an authorization URL.");
      const browser = getBlakeNativePlugin("Browser");
      if (!browser) throw new Error("The Android browser plugin is unavailable. Please update the app.");
      await browser.open({ url: data.url });
      return true;
    }

    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname }
    });
    if (error) throw error;
    return true;
  }

  function isAdminLoggedIn() {
    const user = getUser();
    if (!user || !user.email) return false;
    const allowed = (window.BLAKE_CONFIG?.ADMIN_EMAILS || []).map((e) => e.toLowerCase());
    return allowed.includes(user.email.toLowerCase());
  }

  function logoutAdmin() {
    localStorage.removeItem(ADMIN_KEY);
    localStorage.removeItem("blake_admin_email");
  }

  function getAnalytics() {
    const db = getDb();
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    const paidStatuses = new Set(["approved", "dispatched", "delivered"]);
    const validOrders = db.orders.filter((o) => paidStatuses.has(o.status));
    const rejectedOrders = db.orders.filter((o) => o.status === "rejected");

    const calcProfit = (o) =>
      o.items.reduce((s, it) => {
        const cost = Number(it.unitCost || 0);
        return s + (Number(it.unitPrice || 0) - cost) * Number(it.quantity || 0);
      }, 0);

    const calcCost = (o) =>
      o.items.reduce((s, it) => {
        const cost = Number(it.unitCost || 0);
        return s + cost * Number(it.quantity || 0);
      }, 0);

    const totalRevenue = validOrders.reduce((s, o) => s + o.totalAmount, 0);
    const totalCost = validOrders.reduce((s, o) => s + calcCost(o), 0);
    const totalProfit = totalRevenue - totalCost;

    const now = new Date();
    const daily = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      const list = validOrders.filter((o) => o.createdAt.slice(0, 10) === key);
      daily.push({
        label: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        revenue: list.reduce((s, o) => s + o.totalAmount, 0),
        profit: list.reduce((s, o) => s + calcProfit(o), 0)
      });
    }

    const monthly = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      const list = validOrders.filter((o) => o.createdAt.slice(0, 7) === key);
      monthly.push({
        label: d.toLocaleDateString("en-US", { month: "short" }),
        revenue: list.reduce((s, o) => s + o.totalAmount, 0),
        profit: list.reduce((s, o) => s + calcProfit(o), 0)
      });
    }

    const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()];
    const yearly = years.map((yr) => {
      const list = validOrders.filter((o) => new Date(o.createdAt).getFullYear() === yr);
      return {
        label: String(yr),
        revenue: list.reduce((s, o) => s + o.totalAmount, 0),
        profit: list.reduce((s, o) => s + calcProfit(o), 0)
      };
    });

    const productBreakdown = db.products.map((p) => {
      let unitsSold = 0;
      let revenue = 0;
      let cost = 0;
      for (const o of validOrders) {
        for (const it of o.items) {
          if (it.productId === p.id) {
            unitsSold += it.quantity;
            revenue += it.lineTotal;
            cost += Number(it.unitCost || 0) * Number(it.quantity || 0);
          }
        }
      }
      const autoIncoming = Math.max(0, Number(p.stockQuantity || 0)) + unitsSold;
      return {
        ...p,
        stockIncoming: autoIncoming,
        unitsSold,
        revenue,
        cost,
        profit: revenue - cost
      };
    });

    const totalStock = db.products.reduce((s, p) => s + Math.max(0, Number(p.stockQuantity || 0)), 0);
    const totalIncoming = productBreakdown.reduce((s, p) => s + p.stockIncoming, 0);

    const users = db.users.map((u) => {
      const uo = db.orders.filter((o) => o.userEmail.toLowerCase() === u.email.toLowerCase());
      return {
        ...u,
        orderCount: uo.length,
        totalSpent: uo.filter((o) => paidStatuses.has(o.status)).reduce((s, o) => s + o.totalAmount, 0)
      };
    });

    return {
      totalRevenue,
      totalCost,
      totalProfit,
      rejectedCount: rejectedOrders.length,
      rejectedValue: rejectedOrders.reduce((s, o) => s + o.totalAmount, 0),
      pendingCount: db.orders.filter((o) => o.status === "pending_review").length,
      totalStock,
      totalIncoming,
      daily,
      monthly,
      yearly,
      productBreakdown,
      users,
      orders: db.orders,
      tickets: db.tickets
    };
  }

  // ===== Supabase Live Multi-Device Sync Layer =====
  function mapProductRow(r) {
    const fb = window.BLAKE_DATA.INITIAL_PRODUCTS.find((p) => p.id === r.id) || {};
    return {
      ...fb, id:r.id, slug:r.slug, sku:r.sku, name:r.name, category:r.category,
      tagline:r.tagline || fb.tagline || "", shortDesc:r.short_desc || fb.shortDesc || "",
      fullDesc:r.full_desc || fb.fullDesc || "", packSize:r.pack_size || fb.packSize || "",
      supplyLength:r.supply_length || fb.supplyLength || "",
      usageDirections:r.usage_directions || fb.usageDirections || "",
      ingredients:r.ingredients || fb.ingredients || [], benefits:r.benefits || fb.benefits || [],
      warnings:r.warnings || fb.warnings || "", allergens:r.allergens || fb.allergens || "",
      certifications:r.certifications || fb.certifications || [],
      imageUrl:r.image_url || fb.imageUrl, sellingPrice:Number(r.selling_price ?? fb.sellingPrice ?? 0),
      stockQuantity:Number(r.stock_quantity ?? 0), sortOrder:Number(r.sort_order ?? fb.sortOrder ?? 99),
      isActive:r.is_active !== false
    };
  }

  function mapOrderRow(o) {
    return {
      id:o.id, orderNumber:o.order_number, userId:o.user_id, userEmail:o.user_email,
      customerName:o.customer_name, phone:o.phone, shippingAddress:o.shipping_address,
      city:o.city, notes:o.notes || "",
      deliveryDistrictId:o.delivery_district_id || "", deliveryDistrictName:o.delivery_district_name || "",
      deliveryCityId:o.delivery_city_id || "", deliveryCityName:o.delivery_city_name || "",
      deliveryPostalCode:o.delivery_postal_code || "", paymentMethod:o.payment_method,
      paymentSlipDataUrl:o.payment_slip_url || "", bankReference:o.bank_reference || "",
      status:o.status, rejectionReason:o.rejection_reason || "", courierName:o.courier_name || "",
      courierTrackingId:o.courier_tracking_id || "", koombiyoWaybillId:o.koombiyo_waybill_id || "", koombiyoSubmissionStatus:o.koombiyo_submission_status || "not_submitted", koombiyoLastError:o.koombiyo_last_error || "", subtotalAmount:Number(o.subtotal_amount ?? o.total_amount ?? 0), deliveryFee:Number(o.delivery_fee ?? 0), discountAmount:Number(o.discount_amount ?? 0), couponCode:o.coupon_code || "", totalAmount:Number(o.total_amount || 0),
      items:(o.order_items || []).map(i=>({
        productId:i.product_id, productName:i.product_name, sku:i.sku, quantity:Number(i.quantity),
        unitPrice:Number(i.unit_price), unitCost:Number(i.unit_cost), lineTotal:Number(i.line_total),
        lineProfit:Number(i.line_profit)
      })), createdAt:o.created_at
    };
  }

  async function attachTrackingEvents(sb, orders) {
    const orderIds = orders.map(order => order.id).filter(Boolean);
    if (!orderIds.length) return;
    const { data, error } = await sb.from("order_tracking_events")
      .select("id,order_id,provider,provider_event_id,event_status,event_description,event_location,occurred_at,created_at")
      .in("order_id", orderIds)
      .order("occurred_at", { ascending: false });
    if (error) throw error;
    const eventsByOrder = new Map();
    (data || []).forEach(event => {
      if (!eventsByOrder.has(event.order_id)) eventsByOrder.set(event.order_id, []);
      eventsByOrder.get(event.order_id).push({
        id:event.id, provider:event.provider || "", eventStatus:event.event_status || "",
        eventDescription:event.event_description || "", eventLocation:event.event_location || "",
        occurredAt:event.occurred_at || event.created_at
      });
    });
    orders.forEach(order => { order.trackingEvents = eventsByOrder.get(order.id) || []; });
  }
  async function syncPublicData(sb, db) {
    const [productsResult, settingsResult] = await Promise.all([
      sb.from("store_products")
        .select("id,slug,sku,name,category,tagline,short_desc,full_desc,pack_size,supply_length,usage_directions,ingredients,benefits,warnings,allergens,certifications,image_url,selling_price,stock_quantity,sort_order,is_active")
        .order("sort_order", {ascending:true}),
      sb.from("site_settings").select("value").eq("key","store_config").maybeSingle()
    ]);
    if (productsResult.error) throw productsResult.error;
    if (productsResult.data?.length) db.products = productsResult.data.map(mapProductRow);
    if (settingsResult.error && settingsResult.error.code !== "PGRST116") throw settingsResult.error;
    if (settingsResult.data?.value) db.settings = {...window.BLAKE_DATA.DEFAULT_SETTINGS,...settingsResult.data.value};
  }

  async function syncCustomerData(sb, db, user) {
    const uid = user.id;
    const [ordersResult, ticketsResult, notificationsResult] = await Promise.all([
      sb.from("orders").select("id,order_number,user_id,user_email,customer_name,phone,shipping_address,city,notes,delivery_district_id,delivery_district_name,delivery_city_id,delivery_city_name,delivery_postal_code,payment_method,payment_slip_url,bank_reference,status,rejection_reason,courier_name,courier_tracking_id,koombiyo_waybill_id,koombiyo_submission_status,koombiyo_last_error,total_amount,created_at,order_items(id,product_id,product_name,sku,quantity,unit_price,unit_cost,line_total,line_profit)")
        .eq("user_id",uid).order("created_at",{ascending:false}).limit(50),
      sb.from("support_tickets").select("id,ticket_number,user_id,user_email,subject,category,order_number,priority,status,created_at,updated_at,ticket_messages(id,sender_role,sender_email,message,created_at)")
        .eq("user_id",uid).order("updated_at",{ascending:false}).limit(30),
      sb.from("notifications").select("id,user_email,title,message,link,is_read,created_at")
        .eq("user_id",uid).order("created_at",{ascending:false}).limit(30)
    ]);
    if (ordersResult.error) throw ordersResult.error;
    if (ticketsResult.error) throw ticketsResult.error;
    if (notificationsResult.error) throw notificationsResult.error;
    db.orders = (ordersResult.data || []).map(mapOrderRow);
    await attachTrackingEvents(sb, db.orders);
    db.tickets = (ticketsResult.data || []).map(t=>({
      id:t.id,ticketNumber:t.ticket_number,userEmail:t.user_email,subject:t.subject,
      category:t.category,orderNumber:t.order_number || "",priority:t.priority,status:t.status,
      createdAt:t.created_at,updatedAt:t.updated_at,
      messages:(t.ticket_messages || []).map(m=>({senderRole:m.sender_role,senderEmail:m.sender_email,message:m.message,createdAt:m.created_at}))
    }));
    db.notifications = (notificationsResult.data || []).map(n=>({
      id:n.id,userEmail:n.user_email,title:n.title,message:n.message,link:n.link || "dashboard.html",
      isRead:Boolean(n.is_read),createdAt:n.created_at
    }));
    const {data:profile,error:profileError}=await sb.from("profiles")
      .select("id,email,full_name,phone,phone_verified,verified_phone,default_address,registered_at,last_login_at")
      .eq("id",uid).maybeSingle();
    if (profileError) throw profileError;
    if (profile) {
      const mapped={id:profile.id,email:profile.email,fullName:profile.full_name || profile.email.split("@")[0],
        phone:profile.phone || "",phoneVerified:Boolean(profile.phone_verified),verifiedPhone:profile.verified_phone || "",defaultAddress:profile.default_address || "",
        registeredAt:profile.registered_at,lastLoginAt:profile.last_login_at};
      db.users=[mapped,...db.users.filter(u=>u.email?.toLowerCase()!==mapped.email.toLowerCase())];
      localStorage.setItem(USER_KEY,JSON.stringify({...getUser(),...mapped}));
    }
  }

  async function syncAdminData(sb, db) {
    // Admin-only datasets are fetched only after a signed-in allowlisted account requests them.
    const [ordersResult,ticketsResult,notificationsResult,profilesResult,adminProductsResult] = await Promise.all([
      sb.from("orders").select("id,order_number,user_id,user_email,customer_name,phone,shipping_address,city,notes,delivery_district_id,delivery_district_name,delivery_city_id,delivery_city_name,delivery_postal_code,payment_method,payment_slip_url,bank_reference,status,rejection_reason,courier_name,courier_tracking_id,koombiyo_waybill_id,koombiyo_submission_status,koombiyo_last_error,total_amount,created_at,order_items(id,product_id,product_name,sku,quantity,unit_price,unit_cost,line_total,line_profit)")
        .order("created_at",{ascending:false}).limit(100),
      sb.from("support_tickets").select("id,ticket_number,user_id,user_email,subject,category,order_number,priority,status,created_at,updated_at,ticket_messages(id,sender_role,sender_email,message,created_at)")
        .order("updated_at",{ascending:false}).limit(100),
      sb.from("notifications").select("id,user_email,title,message,link,is_read,created_at")
        .order("created_at",{ascending:false}).limit(100),
      sb.from("profiles").select("id,email,full_name,phone,phone_verified,verified_phone,default_address,registered_at,last_login_at")
        .order("last_login_at",{ascending:false}).limit(100),
      sb.from("products").select("id,cost_price,stock_incoming,stock_quantity,selling_price")
        .order("sort_order",{ascending:true})
    ]);
    for (const result of [ordersResult,ticketsResult,notificationsResult,profilesResult,adminProductsResult]) if(result.error) throw result.error;

    // Fetch order lines explicitly as well as through the nested relationship.
    // This avoids silently rendering an empty products list when PostgREST's
    // embedded relationship is not included in the returned order payload.
    const orderIds = (ordersResult.data || []).map(order => order.id);
    let orderItems = [];
    if (orderIds.length) {
      const { data, error } = await sb.from("order_items")
        .select("id,order_id,product_id,product_name,sku,quantity,unit_price,unit_cost,line_total,line_profit")
        .in("order_id", orderIds);
      if (error) throw error;
      orderItems = data || [];
    }
    const itemsByOrder = new Map();
    for (const item of orderItems) {
      const list = itemsByOrder.get(item.order_id) || [];
      list.push({
        productId:item.product_id, productName:item.product_name, sku:item.sku,
        quantity:Number(item.quantity), unitPrice:Number(item.unit_price),
        unitCost:Number(item.unit_cost), lineTotal:Number(item.line_total),
        lineProfit:Number(item.line_profit)
      });
      itemsByOrder.set(item.order_id, list);
    }

    const adminProductMap = new Map((adminProductsResult.data || []).map(p=>[p.id,p]));
    db.products = db.products.map(p=>{
      const adminProduct=adminProductMap.get(p.id);
      return adminProduct ? {...p,costPrice:Number(adminProduct.cost_price || 0),
        stockIncoming:Number(adminProduct.stock_incoming || 0),
        stockQuantity:Number(adminProduct.stock_quantity || 0),
        sellingPrice:Number(adminProduct.selling_price || p.sellingPrice || 0)} : p;
    });
    db.orders=(ordersResult.data || []).map(row => {
      const order = mapOrderRow(row);
      const explicitItems = itemsByOrder.get(row.id) || [];
      if (explicitItems.length) order.items = explicitItems;
      return order;
    });
    await attachTrackingEvents(sb, db.orders);
    const slipOrders=db.orders.filter(order=>order.paymentSlipDataUrl);
    if(slipOrders.length) {
      const {data,error}=await sb.storage.from("payment-slips")
        .createSignedUrls(slipOrders.map(order=>order.paymentSlipDataUrl),600);
      if(error) throw error;
      const signedByPath=new Map((data || []).map(item=>[item.path,item.signedUrl]));
      for(const order of slipOrders) order.paymentSlipSignedUrl=signedByPath.get(order.paymentSlipDataUrl) || "";
    }
    db.tickets=(ticketsResult.data || []).map(t=>({
      id:t.id,ticketNumber:t.ticket_number,userEmail:t.user_email,subject:t.subject,category:t.category,
      orderNumber:t.order_number || "",priority:t.priority,status:t.status,createdAt:t.created_at,updatedAt:t.updated_at,
      messages:(t.ticket_messages || []).map(m=>({senderRole:m.sender_role,senderEmail:m.sender_email,message:m.message,createdAt:m.created_at}))
    }));
    db.notifications=(notificationsResult.data || []).map(n=>({
      id:n.id,userEmail:n.user_email,title:n.title,message:n.message,link:n.link || "dashboard.html",
      isRead:Boolean(n.is_read),createdAt:n.created_at
    }));
    db.users=(profilesResult.data || []).map(u=>({
      id:u.id,email:u.email,fullName:u.full_name || u.email.split("@")[0],phone:u.phone || "",phoneVerified:Boolean(u.phone_verified),verifiedPhone:u.verified_phone || "",
      defaultAddress:u.default_address || "",registeredAt:u.registered_at,lastLoginAt:u.last_login_at
    }));
  }

  async function syncPublicCatalog() {
    const sb=getSupabaseClient();
    if(!sb) return false;
    try {
      const db=getDb();
      await syncPublicData(sb,db);
      saveDb(db);
      return true;
    } catch(error) {
      console.error("Blake Global catalogue sync failed:",error);
      return false;
    }
  }

  async function syncFromSupabase() {
    const sb=getSupabaseClient();
    if(!sb) return false;
    try {
      const db=getDb();
      await syncPublicData(sb,db);
      const {data:{user},error:authError}=await sb.auth.getUser();
      if(authError && authError.name!=="AuthSessionMissingError") throw authError;
      if(user?.id) {
        const localUser=getUser();
        const admin=Boolean(localUser?.email && (window.BLAKE_CONFIG?.ADMIN_EMAILS || [])
          .some(e=>e.toLowerCase()===localUser.email.toLowerCase()));
        if(admin) await syncAdminData(sb,db);
        else await syncCustomerData(sb,db,user);
      } else {
        db.orders=[]; db.tickets=[]; db.notifications=[];
      }
      saveDb(db);
      return true;
    } catch(error) {
      console.error("Blake Global sync failed:",error);
      return false;
    }
  }

  async function uploadSlipAsync(file) {
    const sb=getSupabaseClient();
    if(!sb || !file) throw new Error("Secure payment-slip storage is not available. Please try again later.");
    const {data:{user},error:authError}=await sb.auth.getUser();
    if(authError || !user?.id) throw new Error("Please sign in with Google before uploading your payment slip.");
    const allowed=["image/jpeg","image/png","image/webp","application/pdf"];
    if(!allowed.includes(file.type)) throw new Error("Please upload a JPG, PNG, WebP or PDF payment slip.");
    if(file.size>5*1024*1024) throw new Error("Payment slip must be 5 MB or smaller.");
    const ext=({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"})[file.type];
    const path=user.id+"/slip-"+crypto.randomUUID()+"."+ext;
    const {error}=await sb.storage.from("payment-slips").upload(path,file,{upsert:false,contentType:file.type});
    if(error) throw new Error("Payment slip upload failed: "+error.message);
    return path;
  }

  async function getCouponsAsync() {
    if (!isAdminLoggedIn()) throw new Error("Admin access is required to manage coupons.");
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase connection is unavailable.");
    const { data: { user }, error: authError } = await sb.auth.getUser();
    if (authError || !user?.id) throw new Error("Please sign in again with your authorized Admin account.");
    const { data, error } = await sb.from("coupons")
      .select("id,code,discount_percent,is_active,valid_from,valid_until,usage_limit,usage_count,created_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error("Could not load coupons: " + error.message);
    return data || [];
  }

  async function saveCouponAsync(coupon) {
    if (!isAdminLoggedIn()) throw new Error("Admin access is required to manage coupons.");
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase connection is unavailable.");
    const { data: { user }, error: authError } = await sb.auth.getUser();
    if (authError || !user?.id) throw new Error("Please sign in again with your authorized Admin account.");
    const code = String(coupon.code || "").trim().toUpperCase();
    const percent = Number(coupon.discountPercent);
    const usageLimit = coupon.usageLimit === "" || coupon.usageLimit == null ? null : Number(coupon.usageLimit);
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new Error("Use 3–32 characters: A–Z, 0–9, dash or underscore.");
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error("Discount must be between 0.01% and 100%.");
    if (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit < 1)) throw new Error("Usage limit must be a positive whole number.");
    const payload = {
      code, discount_percent: percent, is_active: Boolean(coupon.isActive),
      valid_until: coupon.validUntil ? new Date(coupon.validUntil).toISOString() : null,
      usage_limit: usageLimit, updated_at: new Date().toISOString()
    };
    const query = coupon.id
      ? sb.from("coupons").update(payload).eq("id", coupon.id)
      : sb.from("coupons").insert(payload);
    const { data, error } = await query.select("id,code,discount_percent,is_active,valid_from,valid_until,usage_limit,usage_count,created_at").single();
    if (error) throw new Error("Could not save coupon: " + error.message);
    return data;
  }

  async function verifyCouponAsync(code, subtotal, deliveryFee = 250) {
    const sb = getSupabaseClient();
    if (!sb) return { error: "Secure coupon verification is unavailable. Please try again later." };
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) return { error: "Please enter a coupon code." };
    if (!Number.isFinite(Number(subtotal)) || Number(subtotal) <= 0) return { error: "Your cart total is not valid." };
    try {
      const { data, error } = await sb.rpc("verify_coupon", {
        p_code: cleanCode,
        p_subtotal: Number(subtotal),
        p_delivery_fee: Number(deliveryFee)
      });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.coupon_code) throw new Error("This coupon code is not valid.");
      return { coupon: {
        code: result.coupon_code,
        discountPercent: Number(result.discount_percent),
        subtotalAmount: Number(result.subtotal_amount),
        deliveryFee: Number(result.delivery_fee),
        discountAmount: Number(result.discount_amount),
        totalAmount: Number(result.total_amount)
      }};
    } catch (error) {
      console.warn("Coupon verification failed:", error);
      return { error: error.message || "Could not verify this coupon. Please try again." };
    }
  }

  async function createOrderAsync(payload) {
    const sb=getSupabaseClient();
    if(!sb) return {error:"Secure checkout is not configured. Please try again later."};
    const user=getUser();
    if(!user) return {error:"Please sign in with Google first."};
    if(payload.paymentMethod==="card_pending") return {error:"Card Payment is coming soon. Please select Bank Transfer or Cash on Delivery."};
    const cart=getCart();
    if(!cart.length) return {error:"Your cart is empty."};
    if(payload.paymentMethod==="bank_transfer" && !payload.paymentSlipDataUrl) return {error:"Please upload your bank transfer payment slip."};
    try {
      // Fail closed: never create an order without complete Koombiyo delivery data.
      const deliveryFields = {
        districtId: String(payload.deliveryDistrictId || "").trim(),
        districtName: String(payload.deliveryDistrictName || "").trim(),
        cityId: String(payload.deliveryCityId || "").trim(),
        cityName: String(payload.deliveryCityName || "").trim(),
        postalCode: String(payload.deliveryPostalCode || "").trim()
      };
      if (!deliveryFields.districtId || !deliveryFields.districtName ||
          !deliveryFields.cityId || !deliveryFields.cityName ||
          !/^[0-9]{5}$/.test(deliveryFields.postalCode)) {
        return {error:"Please select a valid Koombiyo district and city, and enter a 5-digit postal code. No order was placed."};
      }
      const items=cart.map(i=>({product_id:i.productId,quantity:i.quantity}));
      const orderArgs = {
        p_customer_name:payload.customerName,p_phone:payload.phone,
        p_shipping_address:payload.shippingAddress,p_city:payload.city,p_notes:payload.notes || "",
        p_payment_method:payload.paymentMethod,
        p_payment_slip_path:payload.paymentSlipDataUrl || "",
        p_bank_reference:payload.bankReference || "",p_items:items,
        p_delivery_district_id:deliveryFields.districtId,
        p_delivery_district_name:deliveryFields.districtName,
        p_delivery_city_id:deliveryFields.cityId,
        p_delivery_city_name:deliveryFields.cityName,
        p_delivery_postal_code:deliveryFields.postalCode
      };
      const couponCode = String(payload.couponCode || "").trim().toUpperCase();
      orderArgs.p_coupon_code = couponCode;
      const {data,error}=await sb.rpc("place_order_with_delivery",orderArgs);
      if(error) throw error;
      const created=Array.isArray(data)?data[0]:data;
      if(!created?.order_id || !created?.order_number) throw new Error("Order confirmation was not returned by the server.");
      const order={
        id:created.order_id,orderNumber:created.order_number,userEmail:user.email,
        customerName:payload.customerName,phone:payload.phone,shippingAddress:payload.shippingAddress,
        city:payload.city,notes:payload.notes || "",
        deliveryDistrictId:payload.deliveryDistrictId,deliveryDistrictName:payload.deliveryDistrictName,
        deliveryCityId:payload.deliveryCityId,deliveryCityName:payload.deliveryCityName,
        deliveryPostalCode:payload.deliveryPostalCode,paymentMethod:payload.paymentMethod,
        paymentSlipDataUrl:payload.paymentSlipDataUrl || "",bankReference:payload.bankReference || "",
        couponCode:created.coupon_code || "",subtotalAmount:Number(created.subtotal_amount ?? cart.reduce((sum,i)=>sum+i.unitPrice*i.quantity,0)),
        deliveryFee:Number(created.delivery_fee ?? 250),discountAmount:Number(created.discount_amount ?? 0),
        status:"pending_review",courierName:"",courierTrackingId:"",items:cart.map(i=>({
          productId:i.productId,productName:i.name,sku:i.sku,quantity:i.quantity,unitPrice:i.unitPrice,
          lineTotal:i.unitPrice*i.quantity
        })),totalAmount:Number(created.total_amount ?? (cart.reduce((sum,i)=>sum+i.unitPrice*i.quantity,0)+250)),createdAt:new Date().toISOString()
      };
      const db=getDb(); db.orders.unshift(order); saveDb(db);
      clearCart();

      // The RPC has already committed the order. A later refresh failure must
      // never report checkout as failed or encourage the customer to submit twice.
      try {
        await syncFromSupabase();
      } catch (syncError) {
        console.warn("Order was placed, but the follow-up data refresh failed:", syncError);
      }
      return {order};
    } catch(error) {
      console.error("Blake Global order creation failed:",error);
      return {error:error.message || "We could not place your order. Your cart has been kept; please try again."};
    }
  }

  async function submitKoombiyoOrderAsync(orderId) {
    if (!isAdminLoggedIn()) return { error: "Only an authorized admin can submit Koombiyo shipments." };
    const sb = getSupabaseClient();
    if (!sb) return { error: "Supabase connection is unavailable." };
    try {
      const { data, error } = await sb.functions.invoke("koombiyo-integration", { body: { action: "submit_order", order_id: orderId } });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.message || "Koombiyo submission failed.");
      try { await syncFromSupabase(); } catch (refreshError) { console.warn("Koombiyo submission succeeded but refresh failed:", refreshError); }
      return { waybillId: data.waybill_id || data.waybillId || "" };
    } catch (error) {
      console.error("Koombiyo submission failed:", error);
      return { error: error.message || "Could not submit this order to Koombiyo." };
    }
  }
  async function updateOrderStatusAsync(orderId, patch) {
    const sb=getSupabaseClient();
    if(!sb) return {error:"Secure order management is not configured."};
    try {
      const {data,error}=await sb.rpc("admin_update_order",{
        p_order_id:orderId,p_status:patch.status,
        p_rejection_reason:patch.rejectionReason || "",
        p_courier_name:patch.courierName || "",
        p_courier_tracking_id:patch.courierTrackingId || ""
      });
      if(error) throw error;

      // The status change is committed by the RPC. Keep it successful even if
      // the optional dashboard refresh fails, so admins do not retry a committed action.
      try {
        await syncFromSupabase();
      } catch (syncError) {
        console.warn("Order status was updated, but the follow-up data refresh failed:", syncError);
      }
      const updated=getDb().orders.find(o=>o.id===orderId);
      return {order:updated || (Array.isArray(data)?data[0]:data)};
    } catch(error) {
      console.error("Blake Global admin order update failed:",error);
      return {error:error.message || "Could not update this order. Please refresh and try again."};
    }
  }

  async function updateProductAsync(id, patch) {
    const sb = getSupabaseClient();
    if (!sb) return { error: "Secure product management is unavailable. No changes were saved." };
    if (!isAdminLoggedIn()) return { error: "Only an authorized admin can update products." };

    const current = getDb().products.find((product) => product.id === id);
    if (!current) return { error: "Product was not found. Please refresh and try again." };

    const next = { ...current, ...patch };
    const { data, error } = await sb
      .from("products")
      .update({
        cost_price: Math.max(0, Number(next.costPrice || 0)),
        selling_price: Math.max(0, Number(next.sellingPrice || 0)),
        stock_quantity: Math.max(0, Math.floor(Number(next.stockQuantity || 0)))
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Blake Global product update failed:", error);
      return { error: error.message || "Could not save product changes. Please try again." };
    }
    if (!data) return { error: "No product was updated. Check admin permissions and try again." };

    // The public store_products view reads from this same products table.
    // Refreshing from Supabase makes the saved values visible to both website and APK.
    const synced = await syncFromSupabase();
    if (!synced) {
      console.warn("Product update was saved, but the local display refresh failed.");
    }
    const updated = { ...next };
    const db = getDb();
    const index = db.products.findIndex((product) => product.id === id);
    if (index >= 0) db.products[index] = updated;
    else db.products.push(updated);
    saveDb(db);
    return { product: updated };
  }

  async function createTicketAsync(payload) {
    if (isAdminLoggedIn()) return { error: "Admin accounts cannot open support tickets. Please use the Admin Console to manage customer tickets." };
    const sb = getSupabaseClient();
    if (!sb) return { error: "Secure support-ticket service is unavailable. Please try again." };
    const subject = String(payload.subject || "").trim();
    const message = String(payload.message || "").trim();
    if (!subject || !message) return { error: "Please enter both a subject and message." };
    try {
      const { data, error } = await sb.rpc("create_support_ticket", {
        p_subject: subject,
        p_category: String(payload.category || "technical"),
        p_order_number: String(payload.orderNumber || ""),
        p_priority: String(payload.priority || "medium"),
        p_message: message
      });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      await syncFromSupabase();
      return { ticket: getDb().tickets.find(ticket => ticket.id === result?.ticket_id) || result };
    } catch (error) {
      console.error("Blake Global support ticket creation failed:", error);
      return { error: error.message || "Could not open your support ticket. Please try again." };
    }
  }

  async function replyTicketAsync(ticketId, payload) {
    const sb = getSupabaseClient();
    if (!sb) return { error: "Secure support-ticket service is unavailable. Please try again." };
    if (payload.senderRole === "admin") {
      const message = String(payload.message || "").trim();
      if (!message) return { error: "Please enter a reply before sending." };
      try {
        const { data, error } = await sb.rpc("admin_reply_ticket", {
          p_ticket_id: ticketId,
          p_message: message
        });
        if (error) throw error;
        await syncFromSupabase();
        const updated = getDb().tickets.find(ticket => ticket.id === ticketId);
        return { ticket: updated || (Array.isArray(data) ? data[0] : data) };
      } catch (error) {
        console.error("Blake Global support reply failed:", error);
        return { error: error.message || "Could not send the support reply. Please try again." };
      }
    }

    const localTicket = replyTicket(ticketId, payload);
    if (!localTicket) return { error: "Support ticket was not found." };
    try {
      const { error } = await sb.from("ticket_messages").insert({
        ticket_id: ticketId,
        sender_role: payload.senderRole,
        sender_email: payload.senderEmail,
        message: String(payload.message || "").trim()
      });
      if (error) throw error;
      const { error: updateError } = await sb.from("support_tickets")
        .update({ status: localTicket.status, updated_at: new Date().toISOString() })
        .eq("id", ticketId);
      if (updateError) throw updateError;
      await syncFromSupabase();
      return { ticket: getDb().tickets.find(ticket => ticket.id === ticketId) || localTicket };
    } catch (error) {
      console.error("Blake Global customer ticket reply failed:", error);
      return { error: error.message || "Could not send your message. Please try again." };
    }
  }

  async function markNotificationsReadAsync(id) {
    markNotificationsRead(id);
    const sb = getSupabaseClient();
    const user = getUser();
    if (sb && user) {
      try {
        let q = sb.from("notifications").update({ is_read: true }).ilike("user_email", user.email);
        if (id) q = q.eq("id", id);
        await q;
      } catch {}
    }
  }

  async function saveSettingsAsync(next) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("Supabase connection is unavailable. Settings were not saved.");
    const current = getSettings();
    const saved = { ...current, ...next };
    const { error } = await sb.from("site_settings").upsert(
      { key: "store_config", value: saved },
      { onConflict: "key" }
    );
    if (error) throw new Error("Could not save bank settings: " + error.message);
    const db = getDb();
    db.settings = saved;
    saveDb(db);
    return saved;
  }

  const ADMIN_ALERTS_DISMISSED_KEY = "blake_admin_alerts_dismissed_v1";

  function getAdminAlerts() {
    const db = getDb();
    const alerts = [];
    for (const p of db.products) {
      if (p.stockQuantity <= 0) {
        alerts.push({
          id: "stk-out-" + p.id,
          level: "critical",
          title: "Out of Stock: " + p.name,
          message: `${p.sku} has 0 units left! Restock immediately.`
        });
      } else if (p.stockQuantity <= 10) {
        alerts.push({
          id: "stk-low-" + p.id,
          level: "warning",
          title: "Low Stock Alert: " + p.name,
          message: `Only ${p.stockQuantity} units remaining (${p.sku}).`
        });
      }
    }
    const pending = db.orders.filter((o) => o.status === "pending_review").length;
    if (pending > 0) {
      alerts.push({
        id: "ord-pending",
        level: "info",
        title: `${pending} Pending Order(s) Awaiting Approval`,
        message: "Review bank slips & assign courier tracking IDs."
      });
    }
    const openTkts = db.tickets.filter((t) => t.status === "open").length;
    if (openTkts > 0) {
      alerts.push({
        id: "tkt-open",
        level: "info",
        title: `${openTkts} Open Support Ticket(s)`,
        message: "Customers are waiting for support responses."
      });
    }
    // Keep dismissals only while that exact alert remains active. If an alert
    // disappears and later returns, it will be shown again.
    try {
      const activeKeys = new Set(alerts.map((alert) => alert.id + "::" + alert.message));
      const dismissed = JSON.parse(localStorage.getItem(ADMIN_ALERTS_DISMISSED_KEY) || "[]");
      const stillDismissed = dismissed.filter((key) => activeKeys.has(key));
      if (stillDismissed.length !== dismissed.length) {
        localStorage.setItem(ADMIN_ALERTS_DISMISSED_KEY, JSON.stringify(stillDismissed));
      }
      return alerts.filter((alert) => !stillDismissed.includes(alert.id + "::" + alert.message));
    } catch {
      return alerts;
    }
  }

  function dismissAdminAlerts(alertsToDismiss) {
    const current = Array.isArray(alertsToDismiss) ? alertsToDismiss : [];
    try {
      const dismissed = new Set(JSON.parse(localStorage.getItem(ADMIN_ALERTS_DISMISSED_KEY) || "[]"));
      current.forEach((alert) => {
        if (alert && alert.id) dismissed.add(alert.id + "::" + String(alert.message || ""));
      });
      localStorage.setItem(ADMIN_ALERTS_DISMISSED_KEY, JSON.stringify(Array.from(dismissed)));
      return true;
    } catch {
      return false;
    }
  }

  return {
    getDb,
    getUser,
    signInGoogle,
    signOutGoogle,
    getCart,
    refreshCartPrices,
    addToCart,
    updateCartQty,
    clearCart,
    getProducts,
    updateProduct,
    createOrder,
    updateOrderStatus,
    createTicket,
    replyTicket,
    getUserNotifications,
    markNotificationsRead,
    getSettings,
    saveSettings,
    buildCourierUrl,
    getSupabaseClient,
    getAuthDiagnostics,
    syncSupabaseSession,
    signInWithSupabaseGoogle,
    syncFromSupabase,
    syncPublicCatalog,
    uploadSlipAsync,
    verifyCouponAsync,
    getCouponsAsync,
    saveCouponAsync,
    createOrderAsync,
    updateOrderStatusAsync,
    submitKoombiyoOrderAsync,
    updateProductAsync,
    createTicketAsync,
    replyTicketAsync,
    markNotificationsReadAsync,
    saveSettingsAsync,
    getAdminAlerts,
    dismissAdminAlerts,
    isAdminLoggedIn,
    logoutAdmin,
    getAnalytics
  };
})();
