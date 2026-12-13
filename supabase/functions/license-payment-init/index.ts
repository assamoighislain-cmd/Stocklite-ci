import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.47.0";

const BOUTIQUE_PLANS: Record<string, { plan: string; duration_days: number; amount: number; label: string }> = {
  monthly:    { plan: "monthly",    duration_days: 30,  amount: 10000,  label: "Boutique — Mensuel (1 mois)" },
  semiannual: { plan: "semiannual", duration_days: 180, amount: 50000,  label: "Boutique — Semestriel (6 mois)" },
  annual:     { plan: "annual",     duration_days: 365, amount: 100000, label: "Boutique — Annuel (12 mois)" },
};

const ALLOWED_PROVIDERS = new Set(["wave", "orange_money", "mtn_money", "moov_money"]);

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const configuredOrigin = Deno.env.get("APP_URL") ?? "";
  const isAllowed =
    !origin ||
    origin === configuredOrigin ||
    /^https:\/\/[a-z0-9-]+\.(run\.app|vercel\.app|netlify\.app|supabase\.co)$/.test(origin) ||
    /^http:\/\/localhost(:\d+)?$/.test(origin);

  return {
    "Access-Control-Allow-Origin": isAllowed && origin ? origin : configuredOrigin || "https://stocklite.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
    "Vary": "Origin",
  };
}

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Méthode non autorisée" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Authentification requise" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    const anonClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller } } = await anonClient.auth.getUser();
    if (!caller) {
      return new Response(JSON.stringify({ error: "Session invalide" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: callerProfile } = await adminClient
      .from("user_profiles")
      .select("role, tenant_id, status, full_name, email")
      .eq("id", caller.id)
      .maybeSingle();

    if (
      !callerProfile ||
      callerProfile.status !== "active" ||
      (callerProfile.role !== "admin" && callerProfile.role !== "super_admin")
    ) {
      return new Response(JSON.stringify({ error: "Accès réservé aux administrateurs." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const scope = body?.scope === "tenant" ? "tenant" : "location";
    const locationId = typeof body?.location_id === "string" && body.location_id ? body.location_id : null;
    const planKey = typeof body?.plan === "string" ? body.plan : "monthly";
    const planId = typeof body?.plan_id === "string" && body.plan_id ? body.plan_id : null;
    const provider = typeof body?.payment_method === "string" ? body.payment_method : "wave";
    const payerPhone = typeof body?.payer_phone === "string" ? body.payer_phone.trim().slice(0, 32) : "";
    const manualRef = typeof body?.payment_reference === "string" ? body.payment_reference.trim().slice(0, 80) : "";

    if (!ALLOWED_PROVIDERS.has(provider)) {
      return new Response(JSON.stringify({ error: "Opérateur Global Monnaie invalide." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const effectiveTenantId =
      callerProfile.role === "super_admin" && typeof body?.tenant_id === "string" && body.tenant_id
        ? body.tenant_id
        : callerProfile.tenant_id;

    if (!effectiveTenantId) {
      return new Response(JSON.stringify({ error: "Aucune entreprise associée au compte." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let amount = 0;
    let durationDays = 30;
    let canonicalPlan = planKey;
    let resolvedPlanId: string | null = null;
    let targetLabel = "Entreprise";

    if (scope === "location") {
      if (!locationId) {
        return new Response(JSON.stringify({ error: "Veuillez sélectionner une boutique." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: loc } = await adminClient
        .from("sales_locations")
        .select("id, name, tenant_id")
        .eq("id", locationId)
        .eq("tenant_id", effectiveTenantId)
        .maybeSingle();

      if (!loc) {
        return new Response(JSON.stringify({ error: "Boutique introuvable pour votre entreprise." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      targetLabel = loc.name;

      const tier = BOUTIQUE_PLANS[planKey];
      if (!tier) {
        return new Response(JSON.stringify({ error: "Formule boutique invalide." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      amount = tier.amount;
      durationDays = tier.duration_days;
      canonicalPlan = tier.plan;

      const { data: dbPlan } = await adminClient
        .from("license_plans")
        .select("id")
        .eq("scope", "location")
        .eq("duration_days", tier.duration_days)
        .eq("active", true)
        .maybeSingle();
      resolvedPlanId = dbPlan?.id ?? null;
    } else {
      if (!planId) {
        return new Response(JSON.stringify({ error: "Veuillez sélectionner un plan entreprise." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: dbPlan } = await adminClient
        .from("license_plans")
        .select("id, name, price, duration_days, scope")
        .eq("id", planId)
        .eq("active", true)
        .eq("scope", "tenant")
        .maybeSingle();

      if (!dbPlan || Number(dbPlan.price) <= 0) {
        return new Response(JSON.stringify({ error: "Plan entreprise payant introuvable." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      amount = Number(dbPlan.price);
      durationDays = Number(dbPlan.duration_days);
      canonicalPlan = durationDays >= 360 ? "annual" : durationDays >= 170 ? "semiannual" : "monthly";
      resolvedPlanId = dbPlan.id;
    }

    const generatedRef = manualRef || `SL-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    // Optional real payment gateway checkout (e.g. GeniusPay / Global Monnaie gateway)
    const gatewayApiKey = Deno.env.get("PAYMENT_GATEWAY_API_KEY") || Deno.env.get("GENIUSPAY_API_KEY") || "";
    const gatewayApiUrl = Deno.env.get("PAYMENT_GATEWAY_API_URL") || Deno.env.get("GENIUSPAY_API_URL") || "";
    const webhookUrl = `${supabaseUrl}/functions/v1/license-payment-webhook`;
    let checkoutUrl: string | null = null;
    let finalReference = generatedRef;

    if (gatewayApiKey && gatewayApiUrl) {
      const safeGatewayUrl = sanitizeHttpsUrl(gatewayApiUrl);
      if (safeGatewayUrl) {
        const returnOrigin = sanitizeHttpsUrl(Deno.env.get("APP_URL")) ?? "https://stocklite.app";
        const gwRes = await fetch(safeGatewayUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${gatewayApiKey}`,
          },
          body: JSON.stringify({
            amount,
            currency: "XOF",
            reference: generatedRef,
            payment_method: provider,
            customer_phone: payerPhone || undefined,
            customer_email: callerProfile.email || caller.email || undefined,
            customer_name: callerProfile.full_name || undefined,
            description: `Licence StockLite (${scope === "location" ? targetLabel : "Entreprise"} — ${durationDays}j)`,
            webhook_url: webhookUrl,
            return_url: `${returnOrigin}/?license_payment=${encodeURIComponent(generatedRef)}`,
            metadata: {
              tenant_id: effectiveTenantId,
              location_id: locationId,
              scope,
              plan: canonicalPlan,
              duration_days: durationDays,
            },
          }),
        });

        const gwJson = await gwRes.json().catch(() => ({}));
        if (!gwRes.ok) {
          return new Response(JSON.stringify({
            error: gwJson?.message || gwJson?.error || "Impossible d'initialiser la passerelle de paiement.",
          }), {
            status: 502,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        checkoutUrl = sanitizeHttpsUrl(gwJson?.payment_url || gwJson?.checkout_url || gwJson?.data?.payment_url);
        if (typeof gwJson?.reference === "string" && gwJson.reference.trim()) {
          finalReference = gwJson.reference.trim().slice(0, 80);
        }
      }
    }

    const { data: paymentRow, error: insertErr } = await adminClient
      .from("license_payments")
      .insert({
        tenant_id: effectiveTenantId,
        location_id: scope === "location" ? locationId : null,
        scope,
        plan_id: resolvedPlanId,
        amount,
        currency: "XOF",
        plan: canonicalPlan,
        duration_days: durationDays,
        geniuspay_reference: finalReference,
        status: "pending",
        payment_method: provider,
        provider,
        payer_phone: payerPhone || null,
        payment_url: checkoutUrl,
        created_by: caller.id,
        license_created: false,
      })
      .select("*")
      .single();

    if (insertErr) {
      return new Response(JSON.stringify({ error: insertErr.message }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      success: true,
      mode: checkoutUrl ? "gateway" : "mobile_money_pending",
      payment: paymentRow,
      payment_url: checkoutUrl,
    }), {
      status: 201,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({
      error: err instanceof Error ? err.message : "Erreur interne lors de l'initiation du paiement",
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
