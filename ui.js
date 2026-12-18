// Shared UI: Theme, Navbar, Guest Cart, Notifications after Google Sign-In,
// Page Transition Loader with Logo, 3D Scroll Reveals, Red Notification Pulse (stops when seen)
window.BlakeUI = (function () {
  let pendingAdd = null;

  function initTheme() {
    // Always start each fresh page/app load in Light Mode. A previous manual
    // Dark Mode choice must not be restored automatically after reload or sign-in.
    localStorage.setItem("blake_theme_v2", "light");
    document.documentElement.classList.remove("dark");
    ensurePageLoader();
    // Mount customer support independently of header/footer rendering so it
    // appears on every page, including pages without a shared header.
    ensureSupportBubble();
    ensureRightClickProtection();
    initSeasonalEffects();
    initPageTransitions();
  }

  function initSeasonalEffects() {
    const month = new Date().getMonth(); // Browser-local month: January = 0
    const seasons = {
      0: { name: "new-year", symbols: ["✨", "✦", "⭐"], count: 18 },
      1: { name: "valentines", symbols: ["♥", "♡", "💗"], count: 16 },
      3: { name: "avurudu", symbols: ["🌼", "🌸", "✿", "🌺"], count: 22 },
      4: { name: "vesak", symbols: ["🏮", "✨", "✦"], count: 16 },
      9: { name: "deepavali", symbols: ["🪔", "✨", "✦"], count: 16 },
      10: { name: "deepavali", symbols: ["🪔", "✨", "✦"], count: 16 },
      11: { name: "christmas", symbols: ["❄", "❅", "❆", "✧"], count: 24 }
    };
    const season = seasons[month];
    if (!season || document.getElementById("seasonal-effects")) return;

    const layer = document.createElement("div");
    layer.id = "seasonal-effects";
    layer.className = "seasonal-effects seasonal-" + season.name;
    layer.setAttribute("aria-hidden", "true");
    for (let i = 0; i < season.count; i++) {
      const particle = document.createElement("span");
      particle.className = "seasonal-particle";
      particle.textContent = season.symbols[i % season.symbols.length];
      particle.style.left = (Math.random() * 100).toFixed(2) + "%";
      particle.style.top = (-8 + Math.random() * 18).toFixed(2) + "vh";
      particle.style.animationDuration = (9 + Math.random() * 12).toFixed(2) + "s";
      particle.style.animationDelay = (-Math.random() * 18).toFixed(2) + "s";
      particle.style.setProperty("--drift", ((Math.random() - 0.5) * 150).toFixed(0) + "px");
      particle.style.fontSize = (12 + Math.random() * 13).toFixed(0) + "px";
      layer.appendChild(particle);
    }
    document.body.appendChild(layer);
  }

  function ensurePageLoader() {
    // Keep the branded loader visible from the first body paint until the
    // document's load event, including images and page assets.
    document.body.classList.add("page-loading");
    let loader = document.getElementById("page-loader");
    if (!loader) {
      loader = document.createElement("div");
      loader.id = "page-loader";
      loader.className = "active";
      loader.setAttribute("role", "status");
      loader.setAttribute("aria-label", "Loading Blake Global");
      loader.innerHTML = `
        <div class="loader-emblem-wrap">
          <img src="Logo.webp" alt="Blake Global" class="loader-logo" />
        </div>
        <div class="loader-tagline">Blake Global • UK Nutraceuticals</div>
        <div class="loader-bar" aria-hidden="true"></div>
      `;
      document.body.insertBefore(loader, document.body.firstChild);
    } else {
      loader.classList.add("active");
    }

    const startedAt = Date.now();
    let dismissed = false;
    const dismissLoader = () => {
      if (dismissed) return;
      dismissed = true;
      // Keep the logo on screen briefly so fast cached loads still feel smooth.
      const remaining = Math.max(0, 650 - (Date.now() - startedAt));
      setTimeout(() => {
        loader.classList.remove("active");
        document.body.classList.remove("page-loading");
        document.body.classList.add("page-ready");
      }, remaining);
    };

    if (document.readyState === "complete" || document.readyState === "interactive") {
      dismissLoader();
    } else {
      // Release the page as soon as the DOM is interactive. Do not wait for
      // every image or third-party asset: a slow desktop request must never
      // leave an invisible full-screen layer blocking clicks.
      document.addEventListener("DOMContentLoaded", dismissLoader, { once: true });
      window.addEventListener("load", dismissLoader, { once: true });
    }
    // Hard safety fallback for browsers where a lifecycle event is delayed.
    setTimeout(dismissLoader, 1800);
  }

  function navigateWithLoader(href) {
    document.body.classList.add("page-loading");
    const loader = document.getElementById("page-loader");
    if (loader) loader.classList.add("active");
    setTimeout(() => {
      location.href = href;
    }, 260);
  }

  function initPageTransitions() {
    // When the browser restores a page with Back/Forward (including BFCache),
    // never leave the outgoing page's branded loader covering the restored page.
    window.addEventListener("pageshow", (event) => {
      // Only bypass the normal loading animation when restoring a cached page.
      if (!event.persisted) return;
      const loader = document.getElementById("page-loader");
      if (loader) loader.classList.remove("active");
      document.body.classList.remove("page-loading");
      document.body.classList.add("page-ready");
    });

    document.addEventListener("click", (e) => {
      const a = e.target.closest("a");
      if (!a) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("http") || href.startsWith("mailto:") || a.target === "_blank") {
        return;
      }
      if (href.includes(".html")) {
        const samePage = href.split("#")[0] === location.pathname.split("/").pop();
        if (samePage && href.includes("#")) return;
        e.preventDefault();
        navigateWithLoader(href);
      }
    });
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("blake_theme_v2", isDark ? "dark" : "light");
    const btn = document.getElementById("theme-toggle-btn");
    if (btn) btn.textContent = isDark ? "☀️" : "🌙";
  }

  function showToast(text, type) {
    let stack = document.getElementById("toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "toast-stack";
      stack.className = "toast-stack";
      stack.setAttribute("role", "region");
      stack.setAttribute("aria-label", "Notifications");
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    const item = document.createElement("div");
    item.className = "toast-item " + (type || "");
    item.textContent = String(text ?? "");
    item.setAttribute("role", type === "error" ? "alert" : "status");
    stack.appendChild(item);
    setTimeout(() => {
      item.classList.add("toast-item-dismiss");
      setTimeout(() => {
        item.remove();
        if (!stack.children.length) stack.remove();
      }, 220);
    }, 5500);
  }

  function bindAuthClickHandlers() {
    if (document.documentElement.dataset.blakeAuthClicksBound === "true") return;
    document.documentElement.dataset.blakeAuthClicksBound = "true";

    // Delegate auth clicks from document so dynamically re-rendered header/modal
    // buttons always keep working.
    document.addEventListener("click", async (event) => {
      const target = event.target instanceof Element ? event.target : null;

      // Explicit direct navigation for key customer actions. This bypasses
      // animated page-transition handlers that can swallow desktop clicks.
      const directLink = target?.closest("a.blake-direct-navigation");
      if (directLink) {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.location.assign(directLink.href);
        return;
      }

      // Notification controls are delegated in capture phase so they remain
      // functional after the shared header is re-rendered.
      const notificationClose = target?.closest("#notif-close-btn");
      if (notificationClose) {
        event.preventDefault();
        event.stopImmediatePropagation();
        document.getElementById("notif-dropdown")?.classList.add("hidden");
        return;
      }

      const notificationButton = target?.closest("#notif-btn");
      if (notificationButton) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const dropdown = document.getElementById("notif-dropdown");
        if (!dropdown) return;
        const opening = dropdown.classList.contains("hidden");
        dropdown.classList.toggle("hidden", !opening);
        if (opening && notificationButton.querySelector(".badge-dot")) {
          window.BlakeStore.markNotificationsReadAsync();
          notificationButton.classList.remove("notif-btn-unread");
          notificationButton.querySelector(".badge-dot")?.remove();
        }
        return;
      }

      const markReadButton = target?.closest("#mark-all-read");
      if (markReadButton) {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.BlakeStore.markNotificationsReadAsync();
        renderHeaderFooter();
        return;
      }

      const openButton = target?.closest("#open-signin-btn");
      if (openButton) {
        event.preventDefault();
        openSignInModal();
        return;
      }

      const cartButton = target?.closest("#cart-open-btn");
      if (cartButton) {
        event.preventDefault();
        openCartDrawer();
        return;
      }

      const googleButton = target?.closest("#sb-google-btn");
      if (!googleButton || googleButton.disabled) return;
      event.preventDefault();
      const originalContent = googleButton.innerHTML;
      googleButton.disabled = true;
      googleButton.textContent = "Connecting to Google...";
      try {
        await window.BlakeStore.signInWithSupabaseGoogle();
      } catch (error) {
        console.error("Blake Global Google Sign-In failed:", error);
        showToast("Google Sign-In failed: " + (error?.message || "Please try again."), "error");
      } finally {
        googleButton.disabled = false;
        googleButton.innerHTML = originalContent;
      }
    }, true);
  }

  function renderHeaderFooter() {
    bindAuthClickHandlers();
    const user = window.BlakeStore.getUser();
    const isAdmin = Boolean(window.BlakeStore.isAdminLoggedIn?.());
    const cart = window.BlakeStore.getCart();
    const cartCount = cart.reduce((s, i) => s + i.quantity, 0);
    const mobileCartCount = document.getElementById("mobile-bottom-cart-count");
    if (mobileCartCount) mobileCartCount.textContent = String(cartCount);
    const notifs = window.BlakeStore.getUserNotifications();
    const unread = notifs.filter((n) => !n.isRead).length;
    const isDark = document.documentElement.classList.contains("dark");
    const cfg = window.BLAKE_CONFIG || {};

    const headerEl = document.getElementById("site-header");
    if (headerEl) {
      // Remove the previous portal before rebuilding the shared header.
      document.getElementById("notif-dropdown")?.remove();
      headerEl.className = "site-header";
      headerEl.innerHTML = `
        <div class="container nav-inner">
          <a href="index.html" class="brand-link">
            <img src="Logo.webp" alt="Blake Global (PVT) LTD" class="brand-logo" />
            <span class="pill pill-emerald hide-xs">UK Certified</span>
          </a>

          <nav class="nav-links" aria-label="Main navigation">
            <a href="index.html#home"><span class="nav-icon-3d">🏠</span> Home</a>
            <a href="index.html#products"><span class="nav-icon-3d">💊</span> Products</a>
            <a href="index.html#why"><span class="nav-icon-3d">🛡️</span> Why Us</a>
            <a href="index.html#about"><span class="nav-icon-3d">🌍</span> About</a>
            <a href="support.html"><span class="nav-icon-3d">🎫</span> Support</a>
            <a href="index.html#contact"><span class="nav-icon-3d">📞</span> Contact</a>
          </nav>

          <div class="nav-actions">
            <button type="button" id="theme-toggle-btn" class="icon-btn" title="Dark / Light Mode">${isDark ? "☀️" : "🌙"}</button>
            <button type="button" id="cart-open-btn" class="btn btn-outline" style="padding:0.45rem 0.7rem">
              🛒 <span class="badge-dot" style="position:static">${cartCount}</span>
            </button>
            ${
              user
                ? `
                  <div style="position:relative">
                    <button type="button" id="notif-btn" class="icon-btn ${unread > 0 ? "notif-btn-unread" : ""}" title="Notifications">
                      🔔
                      ${unread > 0 ? `<span class="badge-dot rose pulsing">${unread}</span>` : ""}
                    </button>
                    <div id="notif-dropdown" class="glass-panel hidden" style="position:absolute;right:0;top:48px;width:min(320px,88vw);border-radius:1rem;padding:1rem;z-index:60">
                      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem">
                        <strong style="font-size:0.85rem">Notifications</strong>
                        <div style="display:flex;align-items:center;gap:0.55rem">
                          ${unread > 0 ? `<button type="button" id="mark-all-read" style="background:none;border:none;color:#3b82f6;font-size:0.75rem;cursor:pointer;font-weight:700">Mark all read</button>` : `<span style="font-size:0.7rem;color:var(--text-muted)">All caught up</span>`}
                          <button type="button" id="notif-close-btn" class="notif-close-btn" aria-label="Close notifications" title="Close notifications">×</button>
                        </div>
                      </div>
                      <div style="max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:0.5rem">
                        ${
                          notifs.length === 0
                            ? `<p style="font-size:0.75rem;color:var(--text-muted);text-align:center;padding:1rem 0">No notifications yet.</p>`
                            : notifs
                                .map(
                                  (n) => `
                          <a href="${n.link || "dashboard.html"}" class="notif-row" data-id="${n.id}" style="display:block;padding:0.6rem;border-radius:0.7rem;border:1px solid ${n.isRead ? "transparent" : "rgba(244,63,94,0.4)"};background:${n.isRead ? "rgba(100,116,139,0.08)" : "rgba(244,63,94,0.1)"}">
                            <div style="font-size:0.76rem;font-weight:700">${n.title}</div>
                            <div style="font-size:0.72rem;color:var(--text-muted);margin-top:2px">${n.message}</div>
                          </a>`
                                )
                                .join("")
                        }
                      </div>
                    </div>
                  </div>

                  <a href="dashboard.html" class="btn btn-primary hide-xs" style="padding:0.5rem 0.85rem;font-size:0.78rem">Dashboard</a>
                  <button type="button" id="signout-btn" class="btn btn-outline hide-xs" style="padding:0.5rem 0.7rem;font-size:0.75rem" title="${user.email}">Sign Out</button>
                `
                : `
                  <button type="button" id="open-signin-btn" class="btn btn-primary" style="padding:0.55rem 0.9rem;font-size:0.8rem">
                    Google Sign In
                  </button>
                `
            }
            <button type="button" id="mobile-menu-btn" class="icon-btn mobile-menu-btn" aria-label="Open menu">☰</button>
          </div>
        </div>

        <!-- Mobile Slide Drawer -->
        <div id="mobile-nav-drawer" class="mobile-nav-drawer">
          <div class="mobile-nav-list">
            <a href="index.html#home"><span class="nav-icon-3d">🏠</span> Home</a>
            <a href="index.html#products"><span class="nav-icon-3d">💊</span> VitaBlake Products</a>
            <a href="index.html#why"><span class="nav-icon-3d">🛡️</span> Why Blake Global</a>
            <a href="index.html#about"><span class="nav-icon-3d">🌍</span> About &amp; Mission</a>
            <a href="support.html"><span class="nav-icon-3d">🎫</span> Support Tickets</a>
            <a href="index.html#contact"><span class="nav-icon-3d">📞</span> Contact (070 607 4840)</a>
            ${
              user
                ? `<a href="dashboard.html" style="color:#3b82f6"><span class="nav-icon-3d">📦</span> My Dashboard &amp; Track Package</a>
                   <button type="button" id="mobile-signout-btn" style="color:#f43f5e">🚪 Sign Out (${user.email})</button>`
                : ``
            }
            ${isAdmin ? `<a href="admin.html" style="color:#3b82f6;font-weight:700"><span class="nav-icon-3d">🔐</span> Admin Panel Login</a>` : ``}
          </div>
        </div>
      `;

      // Move the notification panel outside the sticky/backdrop-filter header.
      // This prevents desktop stacking-context clipping and keeps the popup centered.
      const notificationPopup = headerEl.querySelector("#notif-dropdown");
      if (notificationPopup) document.body.appendChild(notificationPopup);

      document.getElementById("theme-toggle-btn")?.addEventListener("click", toggleTheme);
      const doSignOut = async () => {
        const sb = window.BlakeStore.getSupabaseClient();
        if (sb) await sb.auth.signOut().catch(() => {});
        window.BlakeStore.signOutGoogle();
        showToast("Signed out of Google account.", "info");
        renderHeaderFooter();
        window.dispatchEvent(new CustomEvent("blake:auth-changed"));
      };
      document.getElementById("signout-btn")?.addEventListener("click", doSignOut);
      document.getElementById("mobile-signout-btn")?.addEventListener("click", doSignOut);

      const mobileBtn = document.getElementById("mobile-menu-btn");
      const mobileDrawer = document.getElementById("mobile-nav-drawer");
      mobileBtn?.addEventListener("click", () => {
        const open = mobileDrawer?.classList.toggle("open");
        mobileBtn.textContent = open ? "✕" : "☰";
      });
      mobileDrawer?.querySelectorAll("a").forEach((lnk) => {
        lnk.addEventListener("click", () => {
          mobileDrawer.classList.remove("open");
          if (mobileBtn) mobileBtn.textContent = "☰";
        });
      });

    }

    const footerEl = document.getElementById("site-footer");
    if (footerEl) {
      footerEl.className = "site-footer";
      footerEl.innerHTML = `
        <div class="container">
          <div class="grid-3">
            <div>
              <img src="Logo.webp" alt="Blake Global" class="brand-logo" />
              <p style="font-size:0.83rem;color:var(--text-muted);margin-top:0.75rem;line-height:1.6">
                Blake Global (PVT) LTD — Official Sri Lankan branch of Blake Global Holdings Ltd (UK), delivering MHRA &amp; GMP certified supplements islandwide.
              </p>
            </div>
            <div>
              <h4 style="margin:0 0 0.75rem">Quick Links</h4>
              <div style="display:flex;flex-direction:column;gap:0.45rem;font-size:0.84rem;color:var(--text-muted)">
                <a href="index.html#products">VitaBlake Products</a>
                <a href="dashboard.html">Track Package &amp; Dashboard</a>
                <a href="support.html">Open Support Ticket</a>
                <a href="index.html#contact">Contact Us</a>
                ${isAdmin ? `<a href="admin.html" class="btn btn-outline" style="margin-top:0.35rem;padding:0.4rem 0.75rem;font-size:0.76rem;align-self:flex-start">🔐 Admin Panel Login</a>` : ""}
              </div>
            </div>
            <div>
              <h4 style="margin:0 0 0.75rem">Support &amp; Legal</h4>
              <div style="display:flex;flex-direction:column;gap:0.45rem;font-size:0.84rem;color:var(--text-muted)">
                <a href="${cfg.WHATSAPP_LINK || "https://wa.me/94706074840"}" target="_blank">WhatsApp: ${cfg.WHATSAPP_DISPLAY || "070 607 4840"}</a>
                <a href="mailto:${cfg.SUPPORT_EMAIL || "sales@blakegloballtd.com"}">${cfg.SUPPORT_EMAIL || "sales@blakegloballtd.com"}</a>
                <a href="terms.html">Terms of Service</a>
                <a href="refund-policy.html">Refund &amp; Returns Policy</a>
                <a href="privacy-policy.html">Privacy Policy</a>
              </div>
            </div>
          </div>
          <div style="border-top:1px solid var(--border);margin-top:1rem;padding-top:0.75rem;padding-bottom:0;font-size:0.76rem;color:var(--text-muted);display:flex;flex-wrap:wrap;justify-content:space-between;gap:0.5rem">
            <span>© 2026 Blake Global (PVT) LTD. All rights reserved.</span>
            <span>UK Free Sales Certified • EU Standard Production</span>
          </div>
        </div>
      `;
    }

    ensureModalsAndDrawer();
    ensureScrollTopButton();
    ensureSupportBubble();
    ensureMobileBottomNav();
    ensureRightClickProtection();
  }

  function ensureSupportBubble() {
    // Re-check on every authentication change: hide the widget completely
    // for signed-in admin accounts and on the Admin Console itself.
    if (!window.__blakeSupportAuthListener) {
      window.__blakeSupportAuthListener = true;
      window.addEventListener("blake:auth-changed", ensureSupportBubble);
    }

    const isAdminPage = window.location.pathname.toLowerCase().endsWith("/admin.html");
    const isAdminAccount = Boolean(window.BlakeStore?.isAdminLoggedIn?.());
    const existing = document.getElementById("support-float");
    if (isAdminPage || isAdminAccount) {
      existing?.remove();
      return;
    }
    if (existing) return;

    const cfg = window.BLAKE_CONFIG || {};
    const support = document.createElement("div");
    support.id = "support-float";
    support.innerHTML = `
      <section class="support-float-panel" id="support-float-panel" aria-label="Blake Global customer support" aria-hidden="true">
        <div class="support-float-head">
          <div class="support-float-avatar" aria-hidden="true">BG</div>
          <div class="support-float-heading">
            <strong>Blake Global Support</strong>
            <span><i></i> Here to help you</span>
          </div>
          <button type="button" class="support-float-close" id="support-float-close" aria-label="Close support panel">×</button>
        </div>
        <div class="support-float-body">
          <div class="support-float-message">Hello! 👋 Need help with an order, payment, product, or delivery?</div>
          <a class="support-float-action" href="dashboard.html?tab=tickets">🎫 Open a Support Ticket</a>
          <a class="support-float-whatsapp" href="${cfg.WHATSAPP_LINK || "https://wa.me/94706074840"}" target="_blank" rel="noopener noreferrer">WhatsApp us ↗</a>
          <p>Your support tickets and replies will be available in your customer dashboard.</p>
        </div>
      </section>
      <button type="button" class="support-float-trigger" id="support-float-trigger" aria-label="Open Blake Global Support" aria-expanded="false" aria-controls="support-float-panel">
        <span class="support-float-trigger-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="27" height="27" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/></svg></span>
        <span class="support-float-trigger-label">Need Help?</span>
      </button>
    `;
    document.body.appendChild(support);

    const trigger = support.querySelector("#support-float-trigger");
    const panel = support.querySelector("#support-float-panel");
    const close = support.querySelector("#support-float-close");
    const setOpen = (open) => {
      support.classList.toggle("open", open);
      trigger.setAttribute("aria-expanded", String(open));
      panel.setAttribute("aria-hidden", String(!open));
    };
    trigger.addEventListener("click", () => setOpen(!support.classList.contains("open")));
    close.addEventListener("click", () => setOpen(false));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setOpen(false);
    });
  }

  function ensureMobileBottomNav() {
    const isAdminPage = window.location.pathname.toLowerCase().endsWith("/admin.html");
    const isAdminAccount = Boolean(window.BlakeStore?.isAdminLoggedIn?.());

    // Keep customer navigation available through sign-in and sign-out.
    // Only the Admin Console page or a recognized admin account hides it.
    if (isAdminPage || isAdminAccount) {
      document.getElementById("mobile-bottom-nav")?.remove();
      return;
    }

    if (!window.__blakeMobileNavAuthListener) {
      window.__blakeMobileNavAuthListener = true;
      window.addEventListener("blake:auth-changed", () => {
        ensureMobileBottomNav();
      });
    }

    // Bind the cart action at document level before checking whether the nav
    // already exists. Some pages provide the nav in their own markup, so a
    // listener attached only when creating the nav would otherwise be skipped.
    if (!window.__blakeMobileCartClickBound) {
      window.__blakeMobileCartClickBound = true;
      document.addEventListener("click", (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const cartItem = target?.closest("#mobile-bottom-cart");
        if (!cartItem) return;
        event.preventDefault();
        event.stopPropagation();
        openCartDrawer();
      }, true);
    }

    if (document.getElementById("mobile-bottom-nav")) return;

    const currentPath = window.location.pathname.split("/").pop() || "index.html";
    const isHome = currentPath === "index.html" || currentPath === "";
    const isShop = isHome && window.location.hash === "#products";
    const isCart = false;
    const isAccount = currentPath === "dashboard.html";
    const nav = document.createElement("nav");
    nav.id = "mobile-bottom-nav";
    nav.className = "mobile-bottom-nav";
    nav.setAttribute("aria-label", "Mobile navigation");
    nav.innerHTML = `
      <a href="index.html#home" class="mobile-bottom-item ${isHome && !isShop ? "active" : ""}" aria-label="Home">
        <span class="mobile-bottom-icon" aria-hidden="true">⌂</span><span>Home</span>
      </a>
      <a href="index.html#products" class="mobile-bottom-item ${isShop ? "active" : ""}" aria-label="Shop">
        <span class="mobile-bottom-icon" aria-hidden="true">▦</span><span>Shop</span>
      </a>
      <button type="button" class="mobile-bottom-item" id="mobile-bottom-cart" aria-label="Cart">
        <span class="mobile-bottom-icon" aria-hidden="true">▢</span><span>Cart</span>
        <span class="mobile-bottom-count" id="mobile-bottom-cart-count">${window.BlakeStore.getCart().reduce((sum, item) => sum + item.quantity, 0)}</span>
      </button>
      <a href="dashboard.html" class="mobile-bottom-item ${isAccount ? "active" : ""}" aria-label="Account">
        <span class="mobile-bottom-icon" aria-hidden="true">♙</span><span>Account</span>
      </a>
    `;
    document.body.appendChild(nav);
    window.addEventListener("hashchange", () => {
      const shopActive = window.location.hash === "#products";
      nav.querySelectorAll(".mobile-bottom-item").forEach((item) => item.classList.remove("active"));
      nav.querySelector(shopActive ? 'a[href="index.html#products"]' : 'a[href="index.html#home"]')?.classList.add("active");
    });
  }

  function ensureRightClickProtection() {
    if (window.__blakeRightClickProtectionInstalled) return;
    window.__blakeRightClickProtectionInstalled = true;
    let noticeTimer = null;
    let longPressTimer = null;

    const showProtectedNotice = () => {
      let notice = document.getElementById("protected-content-notice");
      if (!notice) {
        notice = document.createElement("div");
        notice.id = "protected-content-notice";
        notice.setAttribute("role", "status");
        notice.setAttribute("aria-live", "polite");
        notice.innerHTML = '<span class="protected-content-check" aria-hidden="true">✓</span><span><strong>Protected Content</strong><small>Right-click is disabled to protect website content &amp; assets.</small></span>';
        document.body.appendChild(notice);
      }
      // Inline critical styles make the alert visible even if an older cached
      // stylesheet is still being used by the browser.
      Object.assign(notice.style, {
        position: "fixed", top: "calc(16px + env(safe-area-inset-top))",
        left: "50%", zIndex: "2147483647", display: "flex",
        alignItems: "center", gap: "12px", width: "max-content",
        maxWidth: "calc(100vw - 28px)", boxSizing: "border-box",
        padding: "14px 18px", border: "1px solid rgba(255,255,255,.8)",
        borderRadius: "16px", color: "#243044", background: "rgba(255,255,255,.97)",
        boxShadow: "0 12px 38px rgba(15,23,42,.25)", font: "14px/1.4 system-ui,sans-serif",
        opacity: "1", visibility: "visible", transform: "translate(-50%,0)",
        pointerEvents: "none"
      });
      const check = notice.querySelector(".protected-content-check");
      if (check) Object.assign(check.style, {
        display: "grid", flex: "0 0 36px", width: "36px", height: "36px",
        placeItems: "center", borderRadius: "50%", color: "#fff",
        background: "#64748b", fontSize: "20px", fontWeight: "800"
      });
      const strong = notice.querySelector("strong");
      const small = notice.querySelector("small");
      if (strong) Object.assign(strong.style, {display:"block",fontSize:"14px",marginBottom:"3px"});
      if (small) Object.assign(small.style, {display:"block",fontSize:"12px",color:"#64748b"});
      notice.classList.add("show");
      if (noticeTimer) window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => {
        notice.classList.remove("show");
        notice.style.opacity = "0";
        notice.style.transform = "translate(-50%,-10px)";
        notice.style.visibility = "hidden";
      }, 2600);
    };

    const isEditable = (target) => target instanceof Element &&
      Boolean(target.closest("input, textarea, select, [contenteditable='true']"));

    document.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      showProtectedNotice();
    }, true);

    document.addEventListener("copy", (event) => {
      if (isEditable(event.target)) return;
      event.preventDefault();
      showProtectedNotice();
    }, true);
    document.addEventListener("cut", (event) => {
      if (isEditable(event.target)) return;
      event.preventDefault();
      showProtectedNotice();
    }, true);
    document.addEventListener("dragstart", (event) => {
      if (event.target instanceof Element && event.target.closest("img, picture, svg")) {
        event.preventDefault();
        showProtectedNotice();
      }
    }, true);
    document.addEventListener("selectstart", (event) => {
      if (!isEditable(event.target) && !(event.target instanceof Element && event.target.closest("button, a"))) {
        event.preventDefault();
      }
    }, true);

    // Some mobile browsers do not dispatch contextmenu consistently on a
    // long press, so show the same notice from touch/pointer events as backup.
    document.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, button, a")) return;
      longPressTimer = window.setTimeout(showProtectedNotice, 650);
    }, {capture:true, passive:true});
    const cancelLongPress = () => {
      if (longPressTimer) window.clearTimeout(longPressTimer);
      longPressTimer = null;
    };
    ["pointerup", "pointercancel", "pointermove", "scroll"].forEach(type => {
      document.addEventListener(type, cancelLongPress, {capture:true, passive:true});
    });
  }

  function ensureScrollTopButton() {
    if (document.getElementById("scroll-top-btn")) return;
    const btn = document.createElement("button");
    btn.id = "scroll-top-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "Scroll to top");
    btn.innerHTML = "↑";
    document.body.appendChild(btn);
    btn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    window.addEventListener(
      "scroll",
      () => {
        btn.classList.toggle("visible", window.scrollY > 360);
      },
      { passive: true }
    );
  }

  function ensureModalsAndDrawer() {
    if (!document.getElementById("google-signin-modal")) {
      const sb = window.BlakeStore.getSupabaseClient();
      const modal = document.createElement("div");
      modal.id = "google-signin-modal";
      modal.className = "modal-backdrop";
      modal.innerHTML = `
        <div class="modal-card glass-panel" style="text-align:center">
          <button type="button" id="close-signin-modal" style="position:absolute;top:14px;right:14px;background:none;border:none;color:var(--text);font-size:1.2rem;cursor:pointer">✕</button>
          <img src="Logo.webp" alt="Blake Global" style="height:40px;width:auto;margin:0 auto 0.75rem;display:block" />
          <h3 style="margin:0 0 0.35rem;font-size:1.25rem;font-weight:900">Sign in with Google</h3>
          <p style="margin:0 0 1.25rem;font-size:0.8rem;color:var(--text-muted)">You can add products to your cart without signing in. Google Sign-In is required at checkout before placing an order.</p>
          <button type="button" id="sb-google-btn" class="btn" style="width:100%;padding:0.9rem 1.2rem;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;box-shadow:0 8px 20px rgba(0,0,0,0.12);font-size:0.92rem">
            <svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.54-5.17 3.54-8.97z"/><path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96h-3.98v3.14C3.535 21.3 7.575 24 12.255 24z"/><path fill="#FBBC05" d="M5.535 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62h-3.98C.725 8.27.255 10.09.255 12s.47 3.73 1.3 5.38l3.98-3.14z"/><path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0 7.575 0 3.535 2.7 1.555 6.62l3.98 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg>
            Continue with Google
          </button>
          <p style="margin:0.85rem 0 0;font-size:0.72rem;color:var(--text-muted)">
            Secured by Google OAuth 2.0 • Blake Global (PVT) LTD
          </p>
        </div>
      `;
      document.body.appendChild(modal);

      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.remove("open");
      });
      document.getElementById("close-signin-modal").addEventListener("click", () => modal.classList.remove("open"));

    }

    if (!document.getElementById("cart-drawer")) {
      const drawer = document.createElement("div");
      drawer.id = "cart-drawer";
      drawer.className = "drawer-backdrop";
      drawer.innerHTML = `
        <div class="drawer-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:1rem 1.25rem;border-bottom:1px solid var(--border)">
            <strong style="font-size:1.05rem">🛒 Your Wellness Cart</strong>
            <button type="button" id="close-cart-drawer" style="background:none;border:none;color:var(--text);font-size:1.2rem;cursor:pointer">✕</button>
          </div>
          <div id="cart-items-container" style="flex:1;overflow-y:auto;padding:1rem 1.25rem;display:flex;flex-direction:column;gap:0.75rem"></div>
          <div id="cart-footer-container" style="padding:1rem 1.25rem;border-top:1px solid var(--border)"></div>
        </div>
      `;
      document.body.appendChild(drawer);
      drawer.addEventListener("click", (e) => {
        if (e.target === drawer) drawer.classList.remove("open");
      });
      document.getElementById("close-cart-drawer").addEventListener("click", () => drawer.classList.remove("open"));
    }
  }

  function completeSignIn(email, name) {
    const user = window.BlakeStore.signInGoogle(email, name);
    document.getElementById("google-signin-modal")?.classList.remove("open");
    showToast("Signed in as " + user.email);
    if (pendingAdd) {
      const addResult = window.BlakeStore.addToCart(pendingAdd.product, pendingAdd.qty);
      if (addResult?.error) {
        showToast(addResult.error, "error");
      } else {
        showToast(pendingAdd.product.name + " added to cart!");
        openCartDrawer();
      }
      pendingAdd = null;
    }
    renderHeaderFooter();
    window.dispatchEvent(new CustomEvent("blake:auth-changed"));
  }

  function openSignInModal(pending) {
    if (pending) pendingAdd = pending;
    ensureModalsAndDrawer();
    document.getElementById("google-signin-modal")?.classList.add("open");
  }

  function openCartDrawer() {
    // Ensure the shared cart drawer exists on every page before opening it.
    // The mobile bottom navigation is available even on pages without a desktop header.
    ensureModalsAndDrawer();
    renderCartDrawer();
    const drawer = document.getElementById("cart-drawer");
    const panel = drawer?.querySelector(".drawer-panel");
    const cartButton = document.getElementById("cart-open-btn");
    if (!drawer || !panel) return;

    const isDesktop = window.matchMedia("(min-width: 769px)").matches;

    // Make the drawer measurable BEFORE calculating its desktop position.
    // Measuring offsetHeight while the parent is display:none returns zero,
    // which caused the popup to be positioned incorrectly.
    drawer.classList.add("open");

    if (isDesktop && cartButton) {
      const buttonRect = cartButton.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const margin = 12;
      const gap = 8;
      const availableHeight = Math.max(0, window.innerHeight - margin * 2);
      const actualPanelHeight = Math.min(panelRect.height, availableHeight);
      const preferredTop = buttonRect.bottom + gap;
      const maxTop = Math.max(margin, window.innerHeight - actualPanelHeight - margin);
      const top = Math.max(margin, Math.min(preferredTop, maxTop));

      panel.style.left = "auto";
      panel.style.right = Math.max(margin, window.innerWidth - buttonRect.right) + "px";
      panel.style.top = top + "px";
      panel.style.bottom = "auto";
    } else {
      // Mobile retains the original full-height drawer presentation.
      panel.style.left = "";
      panel.style.right = "";
      panel.style.top = "";
      panel.style.bottom = "";
    }
  }

  function renderCartDrawer() {
    const body = document.getElementById("cart-items-container");
    const foot = document.getElementById("cart-footer-container");
    if (!body || !foot) return;
    const cart = window.BlakeStore.getCart();
    if (!cart.length) {
      body.innerHTML = `<p style="text-align:center;color:var(--text-muted);padding:3rem 0;font-size:0.85rem">Your cart is empty.</p>`;
      foot.innerHTML = "";
      return;
    }

    body.innerHTML = cart
      .map(
        (item) => `
      <div class="glass-panel" style="border-radius:1rem;padding:0.75rem;display:flex;gap:0.75rem;align-items:center">
        <img src="${item.imageUrl}" alt="${item.name}" style="width:60px;height:60px;object-fit:contain;background:#fff;border-radius:0.65rem;padding:4px" />
        <div style="flex:1;min-width:0">
          <div style="font-size:0.7rem;color:#3b82f6;font-weight:700">${item.category}</div>
          <div style="font-size:0.85rem;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${item.name}</div>
          <div style="font-size:0.8rem;color:#10b981;font-weight:700">${window.BLAKE_DATA.formatLKR(item.unitPrice)}</div>
          <div style="display:flex;align-items:center;gap:0.5rem;margin-top:0.35rem">
            <button type="button" class="btn btn-outline cart-qty-btn" data-id="${item.productId}" data-q="${item.quantity - 1}" style="padding:0.15rem 0.5rem;font-size:0.8rem">-</button>
            <strong style="font-size:0.8rem">${item.quantity}</strong>
            <button type="button" class="btn btn-outline cart-qty-btn" data-id="${item.productId}" data-q="${item.quantity + 1}" style="padding:0.15rem 0.5rem;font-size:0.8rem">+</button>
            <button type="button" class="btn btn-outline cart-qty-btn" data-id="${item.productId}" data-q="0" style="padding:0.15rem 0.5rem;font-size:0.7rem;margin-left:auto;color:#f43f5e">Remove</button>
          </div>
        </div>
      </div>`
      )
      .join("");

    const subtotal = cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    foot.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.85rem">
        <span style="font-size:0.85rem;color:var(--text-muted)">Subtotal</span>
        <strong style="font-size:1.15rem;color:#10b981">${window.BLAKE_DATA.formatLKR(subtotal)}</strong>
      </div>
      <a href="checkout.html" class="btn btn-emerald" style="width:100%;padding:0.85rem">Proceed to Checkout →</a>
    `;

    body.querySelectorAll(".cart-qty-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const nextCart = window.BlakeStore.updateCartQty(btn.dataset.id, Number(btn.dataset.q));
        const nextCount = nextCart.reduce((sum, item) => sum + item.quantity, 0);
        const mobileCount = document.getElementById("mobile-bottom-cart-count");
        if (mobileCount) mobileCount.textContent = String(nextCount);
        renderCartDrawer();
        renderHeaderFooter();
      });
    });
  }

  function handleAddToCart(product, qty) {
    if (window.BlakeStore.isAdminLoggedIn()) {
      showToast("Admin accounts cannot add products to the cart. Please use a customer account to place orders.", "error");
      return false;
    }
    if (!product || product.stockQuantity <= 0) {
      showToast("Out of Stock: This medicine is currently unavailable.", "error");
      return false;
    }
    const res = window.BlakeStore.addToCart(product, qty || 1);
    if (res?.error) {
      showToast(res.error, "error");
      return false;
    }
    showToast(product.name + " added to cart!");
    renderHeaderFooter();
    openCartDrawer();
    return true;
  }

  function attach3DTilt(selector) {
    document.querySelectorAll(selector).forEach((card) => {
      card.addEventListener("mousemove", (e) => {
        const rect = card.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        card.style.transform = `rotateX(${(0.5 - py) * 10}deg) rotateY(${(px - 0.5) * 12}deg)`;
      });
      card.addEventListener("mouseleave", () => {
        card.style.transform = "rotateX(0deg) rotateY(0deg)";
      });
    });
  }

  function observe3DReveals() {
    const els = document.querySelectorAll(".reveal-3d, .product-card");
    if (!("IntersectionObserver" in window)) {
      els.forEach((el) => el.classList.add("in-view"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.remove("reveal-pending");
            entry.target.classList.add("in-view");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.04 }
    );
    els.forEach((el, i) => {
      const rect = el.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.95) {
        el.classList.add("reveal-pending");
        el.style.transitionDelay = Math.min(i * 0.04, 0.24) + "s";
        io.observe(el);
      } else {
        el.classList.remove("reveal-pending");
        el.classList.add("in-view");
      }
    });
    // Safety fallback so nothing ever stays hidden
    setTimeout(() => {
      els.forEach((el) => {
        el.classList.remove("reveal-pending");
        el.classList.add("in-view");
      });
    }, 1500);
  }

  // Reliable widget mounting: retry after the page DOM and persisted auth state
  // are ready, independently of header/footer rendering on each page.
  // Smooth physical mouse-wheel scrolling on desktop without hijacking
  // touch/trackpad gestures or scrollable menus and panels.
  function installMouseWheelSmoothing() {
    if (window.__blakeSmoothWheelInstalled) return;
    window.__blakeSmoothWheelInstalled = true;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let targetY = window.scrollY;
    let frame = 0;

    window.addEventListener("wheel", (event) => {
      if (event.deltaMode !== 1 || event.ctrlKey || event.shiftKey || !event.cancelable) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], #cart-drawer, .modal-backdrop, .dropdown-menu")) return;

      let node = target;
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        const canScroll = /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
        if (canScroll) {
          const canMoveDown = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
          const canMoveUp = node.scrollTop > 1;
          if ((event.deltaY > 0 && canMoveDown) || (event.deltaY < 0 && canMoveUp)) return;
        }
        node = node.parentElement;
      }

      event.preventDefault();
      targetY = Math.max(0, Math.min(document.documentElement.scrollHeight - window.innerHeight,
        (frame ? targetY : window.scrollY) + event.deltaY * 40));
      if (!frame) {
        const animate = () => {
          const distance = targetY - window.scrollY;
          if (Math.abs(distance) < 0.7) {
            window.scrollTo(0, targetY);
            frame = 0;
            return;
          }
          window.scrollTo(0, window.scrollY + distance * 0.18);
          frame = window.requestAnimationFrame(animate);
        };
        frame = window.requestAnimationFrame(animate);
      }
    }, { passive: false });
  }

  function mountCustomerFloatingUI() {
    installMouseWheelSmoothing();
    try { ensureSupportBubble(); } catch (error) { console.warn("Support bubble mount skipped:", error); }
    try { ensureMobileBottomNav(); } catch (error) { console.warn("Mobile navigation mount skipped:", error); }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountCustomerFloatingUI, { once: true });
  } else {
    mountCustomerFloatingUI();
  }
  window.addEventListener("load", mountCustomerFloatingUI, { once: true });
  window.addEventListener("pageshow", mountCustomerFloatingUI);

  return {
    initTheme,
    navigateWithLoader,
    showToast,
    renderHeaderFooter,
    openSignInModal,
    openCartDrawer,
    handleAddToCart,
    attach3DTilt,
    observe3DReveals
  };
})();
