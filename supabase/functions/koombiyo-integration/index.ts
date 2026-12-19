import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://blakegloballtd.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const BASE_URL = "https://client.koombiyodelivery.lk/clientapi/v2";
type SupabaseClient = ReturnType<typeof createClient>;

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}
function findArray(value: unknown, targetKey: string): unknown[] | null {
  if (!value || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    if (key.toLowerCase() === targetKey.toLowerCase() && Array.isArray(child)) return child;
    if (child && typeof child === "object") {
      const found = findArray(child, targetKey);
      if (found !== null) return found;
    }
  }
  return null;
}
function findValue(value: unknown, targetKey: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  for (const [key, child] of Object.entries(value)) {
    if (key.toLowerCase() === targetKey.toLowerCase()) return child;
    if (child && typeof child === "object") {
      const found = findValue(child, targetKey);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}
function validateAddOrder(body: Record<string, unknown>) {
  const errors: string[] = [];
  for (const field of ["order_number","customer_name","customer_address","customer_city_name","customer_postal_code","description"]) {
    if (typeof body[field] !== "string" || !(body[field] as string).trim()) errors.push(field + " is required");
  }
  for (const field of ["waybill_id","customer_city_id","customer_district_id"]) {
    const value = body[field];
    if ((typeof value !== "string" && typeof value !== "number") || String(value).trim() === "") errors.push(field + " is required");
  }
  if (!/^[0-9]{5}$/.test(String(body.customer_postal_code ?? "").trim())) errors.push("Postal code must contain exactly 5 digits");
  if (!/^\+?[0-9\s-]{7,18}$/.test(String(body.customer_phone ?? "").trim())) errors.push("Invalid customer phone number");
  const method = String(body.payment_method ?? "");
  if (!["cod","bank_transfer"].includes(method)) errors.push("Invalid payment method");
  const cod = Number(body.cod_amount);
  const product = Number(body.product_value);
  if (!Number.isFinite(cod) || cod < 0 || cod > 500000) errors.push("Invalid COD amount");
  else if (method === "cod" && cod < 100) errors.push("COD amount must be at least LKR 100");
  else if (method === "bank_transfer" && cod !== 0) errors.push("Bank transfer COD amount must be 0");
  if (!Number.isFinite(product) || product < 0) errors.push("Invalid product value");
  if (body.special_note != null && typeof body.special_note !== "string") errors.push("special_note must be a string");
  return { valid: errors.length === 0, errors };
}
function extractWaybillIds(items: unknown[]): string[] {
  return items.map((item) => {
    if (typeof item === "string" || typeof item === "number") return String(item).trim();
    if (item && typeof item === "object") {
      const id = (item as Record<string, unknown>).waybill_id;
      if (typeof id === "string" || typeof id === "number") return String(id).trim();
    }
    return null;
  }).filter((id): id is string => id !== null && id !== "");
}
async function getActiveWaybills(headers: Record<string,string>) {
  const response = await fetch(BASE_URL + "/active_waybills", { method:"POST", headers, signal:AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Active waybills API returned " + response.status);
  return extractWaybillIds(findArray(await response.json(), "waybills") ?? []);
}
async function getUsedWaybills(headers: Record<string,string>) {
  const used = new Set<string>();
  const pageSize = 50;
  let offset = 0;
  for (let page = 0; page < 200; page++) {
    const response = await fetch(BASE_URL + "/all_orders", {
      method:"POST", headers, body:JSON.stringify({limit:String(pageSize),offset:String(offset)}),
      signal:AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error("All orders API returned " + response.status);
    const data = await response.json();
    const orders = findArray(data, "orders") ?? [];
    const countValue = findValue(data, "total_count");
    if (typeof countValue !== "number" && typeof countValue !== "string") throw new Error("Koombiyo did not return total_count; refusing unsafe waybill assignment.");
    const totalCount = Number(countValue);
    if (!Number.isFinite(totalCount) || totalCount < 0) throw new Error("Invalid total_count from Koombiyo");
    for (const order of orders) {
      if (order && typeof order === "object") {
        const id = (order as Record<string,unknown>).waybill_id;
        if (typeof id === "string" || typeof id === "number") used.add(String(id).trim());
      }
    }
    offset += orders.length;
    if (offset >= totalCount) return used;
    if (orders.length === 0) throw new Error("Koombiyo pagination stopped before all orders were checked.");
  }
  throw new Error("Too many Koombiyo order pages; refusing unsafe waybill assignment.");
}
async function markFailed(client: SupabaseClient, orderId: string, message: string) {
  const { error } = await client.rpc("mark_koombiyo_order_failed", { p_order_id:orderId, p_error:message.slice(0,1000) });
  if (error) console.error("Could not mark order failed:", error.message);
}
async function markUnknown(client: SupabaseClient, orderId: string, message: string) {
  const { error } = await client.rpc("mark_koombiyo_order_unknown", { p_order_id:orderId, p_error:message.slice(0,1000) });
  if (error) console.error("Could not mark order unknown:", error.message);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:corsHeaders});
  if (req.method !== "POST") return jsonResponse({success:false,message:"Method not allowed"},405);

  let submissionOrderId: string | null = null;
  let submissionStarted = false;
  let orderClaimed = false;
  let submissionSupabase: SupabaseClient | null = null;

  try {
    const requestBody = await req.json().catch(() => ({}));
    if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) return jsonResponse({success:false,message:"Invalid JSON request body"},400);
    const action = requestBody.action ?? "active_waybills";
    const allowedActions = ["active_waybills","districts","cities","delivery_rates","validate_add_order","all_orders","submit_order"];
    if (typeof action !== "string" || !allowedActions.includes(action)) return jsonResponse({success:false,message:"Invalid action"},400);

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return jsonResponse({success:false,message:"Authorization token required"},401);
    const accessToken = authorization.substring(7).trim();
    if (!accessToken) return jsonResponse({success:false,message:"Access token missing"},401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !anonKey) return jsonResponse({success:false,message:"Supabase configuration error"},500);
    const supabase = createClient(supabaseUrl,anonKey,{
      auth:{persistSession:false,autoRefreshToken:false},
      global:{headers:{Authorization:"Bearer " + accessToken}},
    });
    submissionSupabase = supabase;
    const {data:claimsData,error:claimsError} = await supabase.auth.getClaims(accessToken);
    if (claimsError || !claimsData?.claims?.sub) return jsonResponse({success:false,message:"Invalid or expired login token"},401);

    if (!["districts","cities"].includes(action)) {
      const {data:isAdmin,error:adminError} = await supabase.rpc("is_blake_admin");
      if (adminError || isAdmin !== true) return jsonResponse({success:false,message:"Admin access required"},403);
    }
    if (action === "validate_add_order") {
      const validation = validateAddOrder(requestBody);
      if (!validation.valid) return jsonResponse({success:false,validated:false,message:"Order validation failed",errors:validation.errors},400);
      return jsonResponse({success:true,validated:true,message:"Validation successful. No shipment was submitted.",submitted_to_koombiyo:false});
    }

    const apiKey = Deno.env.get("KOOMBIYO_API_KEY");
    const password = Deno.env.get("KOOMBIYO_API_PASSWORD");
    if (!apiKey || !password) return jsonResponse({success:false,message:"Koombiyo configuration missing"},500);
    const loginResponse = await fetch(BASE_URL + "/auth_login",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({api_key:apiKey,password}),signal:AbortSignal.timeout(15000),
    });
    if (!loginResponse.ok) return jsonResponse({success:false,message:"Koombiyo authentication failed"},502);
    const loginData = await loginResponse.json();
    const token = loginData?.data?.accessToken;
    if (typeof token !== "string" || !token) return jsonResponse({success:false,message:"Koombiyo access token unavailable"},502);
    const koombiyoHeaders = {"Content-Type":"application/json",Authorization:"Bearer " + token};

    if (action === "districts" || action === "cities") {
      let body: Record<string,string> = {};
      let endpoint = "districts";
      if (action === "cities") {
        const districtId = requestBody.district_id;
        if (districtId == null || String(districtId).trim() === "") return jsonResponse({success:false,message:"district_id is required"},400);
        if (requestBody.city_name !== undefined && typeof requestBody.city_name !== "string") return jsonResponse({success:false,message:"city_name must be a string"},400);
        body = {district_id:String(districtId).trim()};
        if (typeof requestBody.city_name === "string" && requestBody.city_name.trim()) body.city_name = requestBody.city_name.trim();
        endpoint = "cities";
      }
      const response = await fetch(BASE_URL + "/" + endpoint,{method:"POST",headers:koombiyoHeaders,...(action === "cities" ? {body:JSON.stringify(body)} : {}),signal:AbortSignal.timeout(15000)});
      if (!response.ok) return jsonResponse({success:false,message:"Unable to retrieve " + endpoint},502);
      const data = await response.json();
      const rows = findArray(data,endpoint) ?? [];
      return jsonResponse({success:true,message:endpoint.charAt(0).toUpperCase()+endpoint.slice(1)+" retrieved successfully",count:rows.length,[endpoint]:rows});
    }

    if (action === "delivery_rates") {
      const body: Record<string,string> = {};
      for (const field of ["city_id","zone_id","search","limit","offset"]) {
        const value = requestBody[field];
        if (value == null || value === "") continue;
        if (typeof value !== "string" && typeof value !== "number") return jsonResponse({success:false,message:field+" must be a string or number"},400);
        body[field] = String(value).trim();
      }
      const response = await fetch(BASE_URL+"/delivery_rates",{method:"POST",headers:koombiyoHeaders,body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
      if (!response.ok) return jsonResponse({success:false,message:"Unable to retrieve delivery rates"},502);
      const data = await response.json();
      const rates = findArray(data,"delivery_rates") ?? [];
      return jsonResponse({success:true,message:"Delivery rates retrieved successfully",count:rates.length,delivery_rates:rates,total_count:findValue(data,"total_count") ?? null,filtered_count:findValue(data,"filtered_count") ?? null});
    }

    if (action === "all_orders") {
      const body: Record<string,string> = {limit:"50",offset:"0"};
      for (const field of ["waybill_id","order_status","from_date","to_date","delivery_type","search","limit","offset"]) {
        const value = requestBody[field];
        if (value == null || value === "") continue;
        if (typeof value !== "string" && typeof value !== "number") return jsonResponse({success:false,message:field+" must be a string or number"},400);
        body[field] = String(value).trim();
      }
      const response = await fetch(BASE_URL+"/all_orders",{method:"POST",headers:koombiyoHeaders,body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
      if (!response.ok) return jsonResponse({success:false,message:"Unable to retrieve Koombiyo orders"},502);
      const data = await response.json();
      const orders = findArray(data,"orders") ?? [];
      return jsonResponse({success:true,message:"Koombiyo orders retrieved successfully",count:orders.length,total_count:findValue(data,"total_count") ?? null,orders});
    }

    if (action === "submit_order") {
      const orderId = requestBody.order_id;
      if (typeof orderId !== "string" || !orderId.trim()) return jsonResponse({success:false,message:"order_id is required"},400);
      submissionOrderId = orderId.trim();

      // Use service-role ONLY for SELECTs after the caller has been authenticated and admin-checked.
      // All state-changing RPCs below continue using the caller's JWT so auth.uid() checks remain valid.
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceRoleKey) return jsonResponse({success:false,message:"Server configuration missing SUPABASE_SERVICE_ROLE_KEY"},500);
      const readClient = createClient(supabaseUrl,serviceRoleKey,{auth:{persistSession:false,autoRefreshToken:false}});

      const {data:order,error:orderError} = await readClient.from("orders").select("id,order_number,status,payment_method,customer_name,phone,shipping_address,notes,total_amount,subtotal_amount,discount_amount,delivery_city_id,delivery_city_name,delivery_district_id,delivery_postal_code,koombiyo_waybill_id,koombiyo_submission_status").eq("id",submissionOrderId).maybeSingle();
      if (orderError || !order) return jsonResponse({success:false,message:"Order not found or database read failed",details:orderError?.message ?? null},404);
      if (order.status !== "approved") return jsonResponse({success:false,message:"Only approved orders can be submitted"},409);
      if (order.koombiyo_waybill_id) return jsonResponse({success:false,message:"This order already has a Koombiyo waybill",waybill_id:order.koombiyo_waybill_id},409);
      if (!["cod","bank_transfer"].includes(order.payment_method)) return jsonResponse({success:false,message:"Unsupported payment method"},400);

      const {data:items,error:itemsError} = await readClient.from("order_items").select("product_name,sku,quantity").eq("order_id",submissionOrderId);
      if (itemsError || !items || items.length === 0) return jsonResponse({success:false,message:"Order items could not be retrieved",details:itemsError?.message ?? null},400);

      const {data:claimed,error:claimError} = await supabase.rpc("claim_koombiyo_order",{p_order_id:submissionOrderId});
      if (claimError || claimed !== true) return jsonResponse({success:false,message:"Order could not be claimed. Check its Koombiyo submission status.",details:claimError?.message ?? null},409);
      orderClaimed = true;

      let waybillId: string;
      try {
        const [activeWaybills,usedWaybills] = await Promise.all([getActiveWaybills(koombiyoHeaders),getUsedWaybills(koombiyoHeaders)]);
        waybillId = activeWaybills.find((id)=>!usedWaybills.has(id)) ?? "";
        if (!waybillId) {
          await markFailed(supabase,submissionOrderId,"No unused active Koombiyo waybill was found.");
          orderClaimed = false;
          return jsonResponse({success:false,message:"No unused active waybill is available. No shipment was submitted."},409);
        }
      } catch (error) {
        await markFailed(supabase,submissionOrderId,error instanceof Error ? error.message : "Waybill lookup failed");
        orderClaimed = false;
        return jsonResponse({success:false,message:"Could not safely identify an unused waybill. No shipment was submitted."},502);
      }

      const {data:existingWaybill,error:waybillCheckError} = await readClient.from("orders").select("id").eq("koombiyo_waybill_id",waybillId).maybeSingle();
      if (waybillCheckError) {
        await markFailed(supabase,submissionOrderId,"Waybill database check failed: "+waybillCheckError.message);
        orderClaimed = false;
        return jsonResponse({success:false,message:"Unable to verify waybill availability. No shipment submitted."},500);
      }
      if (existingWaybill) {
        await markFailed(supabase,submissionOrderId,"Waybill "+waybillId+" is already assigned to another Blake order.");
        orderClaimed = false;
        return jsonResponse({success:false,message:"Selected waybill is already assigned. No shipment submitted."},409);
      }

      const subtotal = Number(order.subtotal_amount ?? order.total_amount);
      const discount = Number(order.discount_amount ?? 0);
      const productValue = subtotal-discount;
      const codAmount = order.payment_method === "cod" ? Number(order.total_amount) : 0;
      const description = items.map((item)=>String(item.product_name ?? item.sku ?? "Product")+" x "+item.quantity).join(", ").slice(0,500);
      const shipment = {
        waybill_id:waybillId,order_number:String(order.order_number),customer_name:String(order.customer_name),
        customer_phone:String(order.phone),customer_address:String(order.shipping_address),
        customer_district_id:String(order.delivery_district_id),customer_city_id:String(order.delivery_city_id),
        customer_city_name:String(order.delivery_city_name),customer_postal_code:String(order.delivery_postal_code),
        description,cod_amount:String(codAmount),product_value:String(productValue),
        ...(typeof order.notes === "string" && order.notes.trim() ? {special_note:order.notes.trim().slice(0,500)} : {}),
      };
      const validation = validateAddOrder({...shipment,payment_method:order.payment_method});
      if (!validation.valid) {
        await markFailed(supabase,submissionOrderId,validation.errors.join("; "));
        orderClaimed = false;
        return jsonResponse({success:false,message:"Order data validation failed. No shipment was submitted.",errors:validation.errors},400);
      }

      // From this point onward the request may have reached Koombiyo. Never auto-retry.
      submissionStarted = true;
      let addResponse: Response;
      try {
        addResponse = await fetch(BASE_URL+"/add_order",{method:"POST",headers:koombiyoHeaders,body:JSON.stringify(shipment),signal:AbortSignal.timeout(25000)});
      } catch (error) {
        await markUnknown(supabase,submissionOrderId,"Network error during Koombiyo add_order. Reconcile before retrying. "+(error instanceof Error ? error.message : ""));
        orderClaimed = false;
        return jsonResponse({success:false,submission_status:"unknown",message:"Koombiyo submission result is unknown. Check Koombiyo portal before any retry.",order_number:order.order_number},504);
      }
      const responseText = await addResponse.text();
      if (!addResponse.ok) {
        await markFailed(supabase,submissionOrderId,"Koombiyo rejected add_order ("+addResponse.status+"): "+responseText.slice(0,700));
        orderClaimed = false;
        return jsonResponse({success:false,submission_status:"failed",message:"Koombiyo rejected the shipment",koombiyo_status:addResponse.status,details:responseText.slice(0,1000)},502);
      }
      const {error:completeError} = await supabase.rpc("complete_koombiyo_order",{p_order_id:submissionOrderId,p_waybill_id:waybillId});
      if (completeError) {
        await markUnknown(supabase,submissionOrderId,"Koombiyo accepted shipment but Blake DB save failed. Waybill "+waybillId+". Reconcile before retrying. "+completeError.message);
        orderClaimed = false;
        return jsonResponse({success:false,submission_status:"unknown",message:"Koombiyo accepted the shipment, but Blake could not save the waybill. Do not submit again.",waybill_id:waybillId,details:completeError.message},500);
      }
      orderClaimed = false;
      return jsonResponse({success:true,submission_status:"submitted",message:"Order successfully submitted to Koombiyo",order_number:order.order_number,waybill_id:waybillId,koombiyo_response:responseText.slice(0,1000)});
    }

    const waybills = await getActiveWaybills(koombiyoHeaders);
    return jsonResponse({success:true,message:"Active waybills retrieved successfully",count:waybills.length,waybills});
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error("Koombiyo integration error:",errorMessage);
    if (submissionOrderId && submissionSupabase) {
      if (submissionStarted) {
        await markUnknown(submissionSupabase,submissionOrderId,"Unexpected error during Koombiyo submission. Reconcile before retrying. "+errorMessage);
        return jsonResponse({success:false,submission_status:"unknown",message:"Submission result is unknown. Check Koombiyo portal before retrying."},500);
      }
      if (orderClaimed) {
        await markFailed(submissionSupabase,submissionOrderId,"Submission stopped before calling Koombiyo: "+errorMessage);
      }
    }
    return jsonResponse({success:false,message:"Unable to complete Koombiyo API request"},500);
  }
});