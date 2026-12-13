import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.47.0";

function timingSafeEqualHex(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase().replace(/^sha256=/, "");
  const cleanB = b.trim().toLowerCase().replace(/^sha256=/, "");
  if (cleanA.length !== cleanB.length || cleanA.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < cleanA.length; i++) {
    diff |= cleanA.charCodeAt(i) ^ cleanB.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const webhookSecret = Deno.env.get("PAYMENT_GATEWAY_WEBHOOK_SECRET") || Deno.env.get("GENIUSPAY_WEBHOOK_SECRET") || "";
    if (!webhookSecret) {
      return new Response(JSON.stringify({ error: "Webhook secret not configured" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const rawBody = await req.text();
    const signatureHeader =
      req.headers.get("x-webhook-signature") ||
      req.headers.get("x-geniuspay-signature") ||
      req.headers.get("x-signature") ||
      "";

    const expectedSig = await computeHmacSha256Hex(webhookSecret, rawBody);
    if (!timingSafeEqualHex(signatureHeader, expectedSig)) {
      return new Response(JSON.stringify({ error: "Signature invalide" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const payload = JSON.parse(rawBody);
    const reference: string = String(
      payload?.reference ||
      payload?.data?.reference ||
      payload?.transaction_id ||
      "",
    ).trim();
    const rawStatus: string = String(
      payload?.status ||
      payload?.data?.status ||
      payload?.event ||
      "",
    ).toLowerCase();
    const paidAmount = Number(payload?.amount ?? payload?.data?.amount ?? 0);
    const currency = String(payload?.currency ?? payload?.data?.currency ?? "XOF").toUpperCase();

    if (!reference) {
      return new Response(JSON.stringify({ error: "Référence manquante" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: payment, error: findErr } = await adminClient
      .from("license_payments")
      .select("*")
      .eq("geniuspay_reference", reference)
      .maybeSingle();

    if (findErr || !payment) {
      return new Response(JSON.stringify({ error: "Règlement introuvable" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const isSuccess = ["paid", "success", "succeeded", "completed", "payment.succeeded", "validated"].includes(rawStatus);
    const isFailed = ["failed", "cancelled", "canceled", "rejected", "expired", "payment.failed"].includes(rawStatus);

    if (isSuccess) {
      if (paidAmount > 0 && paidAmount < Number(payment.amount)) {
        return new Response(JSON.stringify({ error: "Montant reçu inférieur au montant attendu" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (currency && payment.currency && currency !== String(payment.currency).toUpperCase()) {
        return new Response(JSON.stringify({ error: "Devise incohérente" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Updating status to 'paid' automatically triggers trg_auto_activate_license_on_payment_paid
      const { error: updErr } = await adminClient
        .from("license_payments")
        .update({
          status: "paid",
          paid_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", payment.id);

      if (updErr) {
        return new Response(JSON.stringify({ error: updErr.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Ensure activation ran idempotently and return result
      const { data: activation, error: actErr } = await adminClient.rpc("activate_license_from_payment", {
        p_payment_id: payment.id,
      });

      if (actErr) {
        return new Response(JSON.stringify({ error: actErr.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ok: true, activated: true, activation }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (isFailed && payment.status === "pending") {
      await adminClient
        .from("license_payments")
        .update({
          status: rawStatus.includes("cancel") ? "cancelled" : "failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", payment.id);
    }

    return new Response(JSON.stringify({ ok: true, status: rawStatus }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({
      error: err instanceof Error ? err.message : "Erreur webhook",
    }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
