import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://blakegloballtd.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const SMSGO_BASE_URL = "https://api.smsgo.lk/api/v1";

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}
function normalizeSriLankanPhone(value: unknown): string {
  let digits = String(value ?? "").replace(/\\D/g, "");
  if (digits.startsWith("0094")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "94" + digits.slice(1);
  if (digits.startsWith("7") && digits.length === 9) digits = "94" + digits;
  return /^947[0-9]{8}$/.test(digits) ? digits : "";
}
async function parseJson(response: Response) {
  return await response.json().catch(() => ({}));
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ success: false, message: "Method not allowed" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ success: false, message: "Invalid request body" }, 400);
    }
    const action = body.action;
    if (!["send_otp", "verify_otp"].includes(action)) {
      return jsonResponse({ success: false, message: "Invalid action" }, 400);
    }

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return jsonResponse({ success: false, message: "Authorization token required" }, 401);
    }
    const accessToken = authorization.slice(7).trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const apiKey = Deno.env.get("SMSGO_API_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !apiKey) {
      return jsonResponse({ success: false, message: "SMS verification service configuration is incomplete" }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: "Bearer " + accessToken } },
    });
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(accessToken);
    const userId = claimsData?.claims?.sub;
    if (claimsError || typeof userId !== "string" || !userId) {
      return jsonResponse({ success: false, message: "Invalid or expired login token" }, 401);
    }
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const smsHeaders = { "Content-Type": "application/json", "X-API-Key": apiKey };

    if (action === "send_otp") {
      const phone = normalizeSriLankanPhone(body.phone);
      if (!phone) return jsonResponse({ success: false, message: "Enter a valid Sri Lankan mobile number." }, 400);

      const now = Date.now();
      const { count: recentCount, error: recentError } = await adminClient
        .from("phone_otp_challenges").select("id", { count: "exact", head: true })
        .eq("user_id", userId).gte("created_at", new Date(now - 60_000).toISOString());
      if (recentError) {
        console.error("OTP rate-limit lookup failed:", recentError.message);
        return jsonResponse({ success: false, message: "Could not check OTP request limits." }, 500);
      }
      if ((recentCount ?? 0) >= 1) {
        return jsonResponse({ success: false, message: "Please wait at least 60 seconds before requesting another OTP." }, 429);
      }
      const { count: dailyCount, error: dailyError } = await adminClient
        .from("phone_otp_challenges").select("id", { count: "exact", head: true })
        .eq("user_id", userId).gte("created_at", new Date(now - 24 * 60 * 60 * 1000).toISOString());
      if (dailyError) {
        console.error("OTP daily-limit lookup failed:", dailyError.message);
        return jsonResponse({ success: false, message: "Could not check OTP request limits." }, 500);
      }
      if ((dailyCount ?? 0) >= 5) {
        return jsonResponse({ success: false, message: "You have reached the daily OTP limit. Please try again later." }, 429);
      }

      const smsResponse = await fetch(SMSGO_BASE_URL + "/otp/send", {
        method: "POST", headers: smsHeaders,
        body: JSON.stringify({ phone, length: 6, expiryMinutes: 5 }),
        signal: AbortSignal.timeout(15000),
      });
      const smsData = await parseJson(smsResponse);
      const referenceId = smsData?.data?.referenceId;
      if (!smsResponse.ok || smsData?.success !== true || typeof referenceId !== "string" || !referenceId) {
        console.error("SMSGo OTP send failed:", smsResponse.status, smsData);
        return jsonResponse({ success: false, message: smsData?.message || "SMSGo could not send the verification code." }, 502);
      }

      const expiresAt = typeof smsData?.data?.expiresAt === "string"
        ? smsData.data.expiresAt : new Date(now + 5 * 60 * 1000).toISOString();
      const { error: insertError } = await adminClient.from("phone_otp_challenges").insert({
        user_id: userId, phone, reference_id: referenceId, expires_at: expiresAt,
      });
      if (insertError) {
        console.error("Could not save OTP challenge:", insertError.message);
        return jsonResponse({ success: false, message: "Could not save the verification request. Please try again." }, 500);
      }
      const result: Record<string, unknown> = {
        success: true, referenceId, phone, expiresAt,
      };
      if (apiKey.startsWith("sg_test_") && typeof smsData?.data?.testCode === "string") {
        result.testCode = smsData.data.testCode;
      }
      return jsonResponse(result);
    }

    const referenceId = typeof body.referenceId === "string" ? body.referenceId.trim() : "";
    const otp = typeof body.otp === "string" ? body.otp.trim() : "";
    if (!referenceId || !/^\\d{6}$/.test(otp)) {
      return jsonResponse({ success: false, message: "A valid OTP reference and 6-digit code are required." }, 400);
    }
    const { data: challenge, error: challengeError } = await adminClient
      .from("phone_otp_challenges")
      .select("id,user_id,phone,reference_id,expires_at,verified_at,attempt_count")
      .eq("reference_id", referenceId).eq("user_id", userId).maybeSingle();
    if (challengeError || !challenge) {
      return jsonResponse({ success: false, message: "OTP request was not found. Please request a new code." }, 404);
    }
    if (challenge.verified_at) return jsonResponse({ success: false, message: "This OTP has already been used." }, 409);
    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ success: false, message: "OTP expired. Please request a new code." }, 410);
    }
    if (Number(challenge.attempt_count) >= 5) {
      return jsonResponse({ success: false, message: "Too many incorrect attempts. Please request a new OTP." }, 429);
    }
    const { error: attemptError } = await adminClient.from("phone_otp_challenges")
      .update({ attempt_count: Number(challenge.attempt_count) + 1 }).eq("id", challenge.id);
    if (attemptError) {
      console.error("Could not record OTP attempt:", attemptError.message);
      return jsonResponse({ success: false, message: "Could not verify the code. Please try again." }, 500);
    }

    const verifyResponse = await fetch(SMSGO_BASE_URL + "/otp/verify", {
      method: "POST", headers: smsHeaders,
      body: JSON.stringify({ referenceId, otp }),
      signal: AbortSignal.timeout(15000),
    });
    const verifyData = await parseJson(verifyResponse);
    if (!verifyResponse.ok || verifyData?.success !== true || verifyData?.data?.status !== "verified") {
      return jsonResponse({ success: false, message: verifyData?.message || "Incorrect or expired OTP." }, 400);
    }

    const verifiedAt = typeof verifyData?.data?.verifiedAt === "string"
      ? verifyData.data.verifiedAt : new Date().toISOString();
    const { error: challengeUpdateError } = await adminClient.from("phone_otp_challenges")
      .update({ verified_at: verifiedAt }).eq("id", challenge.id).is("verified_at", null);
    if (challengeUpdateError) {
      console.error("Could not finalize OTP challenge:", challengeUpdateError.message);
      return jsonResponse({ success: false, message: "OTP was accepted but verification could not be saved. Please contact support." }, 500);
    }
    const { error: profileError } = await adminClient.from("profiles").update({
      phone: challenge.phone, phone_verified: true,
      verified_phone: challenge.phone, phone_verified_at: verifiedAt,
    }).eq("id", userId);
    if (profileError) {
      console.error("Could not update verified profile phone:", profileError.message);
      return jsonResponse({ success: false, message: "Phone verification could not be saved. Please try again." }, 500);
    }
    return jsonResponse({ success: true, status: "verified", phone: challenge.phone, verifiedAt });
  } catch (error) {
    console.error("SMSGo integration error:", error);
    return jsonResponse({
      success: false,
      message: error instanceof Error ? error.message : "SMS verification service failed.",
    }, 500);
  }
});
