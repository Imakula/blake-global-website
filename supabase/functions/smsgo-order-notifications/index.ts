import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const SMSGO_URL = "https://api.smsgo.lk/api/v1/sms/send";

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}
function normalizeSriLankanPhone(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("0094")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "94" + digits.slice(1);
  if (digits.startsWith("7") && digits.length === 9) digits = "94" + digits;
  return /^947[0-9]{8}$/.test(digits) ? digits : "";
}
async function readJson(response: Response) {
  return await response.json().catch(() => ({}));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ success: false, message: "Method not allowed" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    if (!["customer_order_confirmation", "admin_new_order_alert"].includes(action) || typeof body?.order_id !== "string") {
      return jsonResponse({ success: false, message: "Invalid notification request" }, 400);
    }

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return jsonResponse({ success: false, message: "Authorization token required" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const apiKey = Deno.env.get("SMSGO_API_KEY");
    const adminPhoneSetting = Deno.env.get("SMSGO_ADMIN_PHONE") || "";
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !apiKey) {
      return jsonResponse({ success: false, message: "Order SMS service configuration is incomplete" }, 500);
    }
    if (action === "admin_new_order_alert" && !adminPhoneSetting) {
      return jsonResponse({ success: false, message: "Admin SMS recipient is not configured" }, 500);
    }

    const accessToken = authorization.slice(7).trim();
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(accessToken);
    const userId = claimsData?.claims?.sub;
    if (claimsError || typeof userId !== "string" || !userId) {
      return jsonResponse({ success: false, message: "Invalid or expired login token" }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: order, error: orderError } = await admin.from("orders")
      .select("id,user_id,order_number,customer_name,phone,total_amount")
      .eq("id", body.order_id).eq("user_id", userId).maybeSingle();
    if (orderError) {
      console.error("Order SMS: order lookup failed:", orderError.message);
      return jsonResponse({ success: false, message: "Could not load the order for SMS notification" }, 500);
    }
    if (!order) return jsonResponse({ success: false, message: "Order not found for this customer" }, 404);

    const phone = action === "customer_order_confirmation"
      ? normalizeSriLankanPhone(order.phone)
      : normalizeSriLankanPhone(adminPhoneSetting);
    if (!phone) return jsonResponse({ success: false, message: action === "customer_order_confirmation"
      ? "The order does not contain a valid Sri Lankan mobile number"
      : "SMSGO_ADMIN_PHONE is not a valid Sri Lankan mobile number" }, 400);

    // The unique order/type key is an at-most-once guard. Even if the browser
    // retries after a timeout, this order will not generate a duplicate SMS.
    const { data: notification, error: insertError } = await admin.from("order_sms_notifications")
      .insert({
        order_id: order.id,
        notification_type: action,
        recipient: phone,
        status: "sending",
      })
      .select("id")
      .single();

    if (insertError?.code === "23505") {
      return jsonResponse({ success: true, duplicate: true, message: "Confirmation SMS was already attempted for this order." });
    }
    if (insertError || !notification) {
      console.error("Order SMS: could not reserve notification:", insertError?.message);
      return jsonResponse({ success: false, message: "Could not reserve the order SMS notification" }, 500);
    }

    const customerName = String(order.customer_name || "Customer").trim().slice(0, 35);
    const orderNumber = String(order.order_number || "").trim();
    const total = Math.round(Number(order.total_amount || 0)).toLocaleString("en-US");
    const message = action === "customer_order_confirmation"
      ? `Hi ${customerName}, your Blake Global order ${orderNumber} is placed. Total: LKR ${total}. We will update you after review. Thank you!`
      : `Blake Global: New order received. Order: ${orderNumber}. Customer: ${customerName}. Total: LKR ${total}. Please review in Admin Dashboard.`;

    try {
      const smsResponse = await fetch(SMSGO_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
        body: JSON.stringify({
          to: phone,
          message,
          campaignName: action === "customer_order_confirmation" ? "Blake-Order-Confirmation" : "Blake-Admin-New-Order",
        }),
        signal: AbortSignal.timeout(15000),
      });
      const smsData = await readJson(smsResponse);
      if (!smsResponse.ok || smsData?.success !== true || smsData?.data?.status !== "sent") {
        const reason = String(smsData?.message || "SMSGo rejected the confirmation SMS").slice(0, 500);
        await admin.from("order_sms_notifications").update({
          status: "failed",
          error_message: reason,
          provider_message_id: smsData?.data?.id || null,
          provider_server_ref: smsData?.data?.serverRef || null,
        }).eq("id", notification.id);
        console.error("Order confirmation SMS failed:", smsResponse.status, smsData);
        return jsonResponse({ success: false, message: reason }, 502);
      }

      const { error: updateError } = await admin.from("order_sms_notifications").update({
        status: "sent",
        provider_message_id: smsData.data.id || null,
        provider_server_ref: smsData.data.serverRef || null,
        sent_at: smsData.data.sentAt || new Date().toISOString(),
        error_message: null,
      }).eq("id", notification.id);
      if (updateError) console.error("Order SMS sent but status update failed:", updateError.message);

      return jsonResponse({
        success: true,
        status: "sent",
        sandbox: smsData.environment === "sandbox",
        providerMessageId: smsData.data.id || null,
      });
    } catch (smsError) {
      const reason = (smsError instanceof Error ? smsError.message : "SMSGo request failed").slice(0, 500);
      await admin.from("order_sms_notifications").update({
        status: "failed", error_message: reason,
      }).eq("id", notification.id);
      console.error("Order confirmation SMS request failed:", smsError);
      return jsonResponse({ success: false, message: reason }, 502);
    }
  } catch (error) {
    console.error("Order SMS notification error:", error);
    return jsonResponse({
      success: false,
      message: error instanceof Error ? error.message : "Order SMS notification failed",
    }, 500);
  }
});
