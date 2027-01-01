
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("Supabase server configuration is missing.");
}

const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

const SESSION_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: cors,
  });

const hex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const randomBytes = (length: number) =>
  crypto.getRandomValues(new Uint8Array(length));

async function digest(value: string) {
  const result = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );

  return hex(new Uint8Array(result));
}

async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const result = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode(salt),
      iterations: 310000,
      hash: "SHA-256",
    },
    key,
    256,
  );

  return hex(new Uint8Array(result));
}

function validPassword(password: string) {
  return (
    password.length >= 10 &&
    password.length <= 256 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password)
  );
}

function validAccountDetails(name: string, ref: string) {
  return (
    name.length >= 1 &&
    name.length <= 100 &&
    ref.length >= 1 &&
    ref.length <= 60
  );
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;

  let result = 0;

  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}

// ----------------------------------------
// DATABASE AUTHORITATIVE CLOCK
// ----------------------------------------

async function getServerNow(): Promise<Date> {
  const { data, error } = await db.rpc("portal_server_now");

  if (error) {
    console.error("Database clock error:", error.code);
    throw new Error(
      "Could not obtain the authoritative session time.",
    );
  }

  const timestamp = new Date(data);

  if (!data || !Number.isFinite(timestamp.getTime())) {
    throw new Error(
      "The database returned an invalid session timestamp.",
    );
  }

  return timestamp;
}

// ----------------------------------------
// ACCOUNT CREATION
// ----------------------------------------

async function createAccount(
  name: string,
  ref: string,
  password: string,
  admin = false,
) {
  const salt = hex(randomBytes(16));
  const hash = await passwordHash(password, salt);

  const { data, error } = await db
    .from("portal_accounts")
    .insert({
      account_name: name,
      reference_id: ref,
      password_hash: hash,
      password_salt: salt,
      is_admin: admin,
    })
    .select("id,account_name,reference_id,is_admin")
    .single();

  if (error) {
    console.error("Account creation error:", error.code);

    throw new Error(
      error.code === "23505"
        ? "That Reference ID is already registered."
        : "Account creation failed.",
    );
  }

  return data;
}

// ----------------------------------------
// CREATE LOGIN SESSION
// ----------------------------------------

async function createSession(
  accountId: string,
  account: unknown,
) {
  const token = hex(randomBytes(32));
  const tokenHash = await digest(token);

  // Use the Supabase database clock, not the Edge Function clock.
  const serverNow = await getServerNow();

  const expires = new Date(
    serverNow.getTime() + SESSION_DURATION_MS,
  ).toISOString();

  const { error } = await db
    .from("portal_sessions")
    .insert({
      account_id: accountId,
      token_hash: tokenHash,
      expires_at: expires,
    });

  if (error) {
    console.error("Session creation failed:", error.code);
    throw new Error("Could not create login session.");
  }

  return {
    token,
    expires_at: expires,
    account,
  };
}

// ----------------------------------------
// VERIFY LOGIN SESSION
// ----------------------------------------

async function getSession(req: Request) {
  const authorization =
    req.headers.get("Authorization") || "";

  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  const token = match?.[1];

  if (!token || token.length > 256) {
    return null;
  }

  const tokenHash = await digest(token);

  // Use the same database clock used when creating sessions.
  const serverNow = await getServerNow();

  const { data: session, error: sessionError } = await db
    .from("portal_sessions")
    .select("id,account_id,expires_at")
    .eq("token_hash", tokenHash)
    .gt("expires_at", serverNow.toISOString())
    .maybeSingle();

  if (sessionError) {
    console.error("Session lookup failed:", sessionError.code);
    throw new Error("Could not verify the login session.");
  }

  if (!session) {
    return null;
  }

  const { data: account, error: accountError } = await db
    .from("portal_accounts")
    .select(
      "id,account_name,reference_id,is_admin,is_suspended,can_publish_exams",
    )
    .eq("id", session.account_id)
    .maybeSingle();

  if (accountError) {
    console.error("Account lookup failed:", accountError.code);
    throw new Error("Could not verify the account.");
  }

  if (!account || account.is_suspended) {
    return null;
  }

  return {
    token,
    session,
    account,
  };
}

// ----------------------------------------
// MAIN AUTHENTICATION API
// ----------------------------------------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ error: "POST required." }, 405);
  }

  try {
    const contentLength = Number(
      req.headers.get("content-length") || 0,
    );

    if (contentLength > 32 * 1024) {
      return json({ error: "Request is too large." }, 413);
    }

    const body = await req.json();

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return json({ error: "Invalid request body." }, 400);
    }

    const action = String(body.action || "");

    // ------------------------------------
    // REGISTER ACCOUNT
    // ------------------------------------

    if (action === "register") {
      const name = String(body.name || "").trim();
      const ref = String(body.ref || "").trim();
      const password = String(body.password || "");

      if (!validAccountDetails(name, ref) || !password) {
        return json({
          error: "Complete all required fields.",
        }, 400);
      }

      if (body.agree !== true) {
        return json({
          error: "You must accept the registration agreement.",
        }, 400);
      }

      if (!validPassword(password)) {
        return json({
          error:
            "Password must contain at least 10 characters, uppercase and lowercase letters, and a number.",
        }, 400);
      }

      const account = await createAccount(
        name,
        ref,
        password,
      );

      return json({
        success: true,
        account,
      });
    }

    // ------------------------------------
    // FIRST ADMINISTRATOR SETUP
    // ------------------------------------

    if (action === "owner-setup") {
      const setupKey = Deno.env.get("OWNER_SETUP_KEY");

      if (
        !setupKey ||
        typeof body.setup_key !== "string" ||
        !safeEqual(body.setup_key, setupKey)
      ) {
        return json({
          error: "Owner setup is not authorized.",
        }, 403);
      }

      const { count, error } = await db
        .from("portal_accounts")
        .select("id", {
          count: "exact",
          head: true,
        })
        .eq("is_admin", true);

      if (error) {
        throw new Error("Could not verify owner setup.");
      }

      if ((count || 0) > 0) {
        return json({
          error: "An owner account already exists.",
        }, 409);
      }

      const name = String(body.name || "").trim();
      const ref = String(body.ref || "").trim();
      const password = String(body.password || "");

      if (!validAccountDetails(name, ref)) {
        return json({
          error:
            "Provide a valid account name and Reference ID.",
        }, 400);
      }

      if (!validPassword(password)) {
        return json({
          error:
            "Password must contain at least 10 characters, uppercase and lowercase letters, and a number.",
        }, 400);
      }

      const account = await createAccount(
        name,
        ref,
        password,
        true,
      );

      return json({
        success: true,
        account,
      });
    }

    // ------------------------------------
    // LOGIN
    // ------------------------------------

    if (action === "login") {
      const ref = String(body.ref || "").trim();
      const password = String(body.password || "");

      if (
        !ref ||
        ref.length > 60 ||
        !password ||
        password.length > 256
      ) {
        return json({
          error: "Invalid Reference ID or password.",
        }, 401);
      }

      const { data: account, error } = await db
        .from("portal_accounts")
        .select(
          "id,account_name,reference_id,password_hash,password_salt,is_admin,is_suspended",
        )
        .eq("reference_id", ref)
        .maybeSingle();

      if (error) {
        console.error("Login account lookup failed:", error.code);
        throw new Error("Could not verify account credentials. Please try again.");
      }

      if (!account || account.is_suspended) {
        return json({
          error: "Invalid Reference ID or password.",
        }, 401);
      }

      const hash = await passwordHash(
        password,
        account.password_salt,
      );

      if (!safeEqual(hash, account.password_hash)) {
        return json({
          error: "Invalid Reference ID or password.",
        }, 401);
      }

      const serverNow = await getServerNow();

      const { error: updateError } = await db
        .from("portal_accounts")
        .update({
          last_seen_at: serverNow.toISOString(),
          last_login_at: serverNow.toISOString(),
        })
        .eq("id", account.id);

      if (updateError) {
        throw new Error(
          "Could not update account activity.",
        );
      }

      return json(
        await createSession(account.id, {
          id: account.id,
          account_name: account.account_name,
          reference_id: account.reference_id,
          is_admin: account.is_admin,
        }),
      );
    }

    // ------------------------------------
    // CHANGE PASSWORD
    // ------------------------------------

    if (action === "change-password") {
      const auth = await getSession(req);

      if (!auth) {
        return json({ error: "Your session has expired. Please log in again." }, 401);
      }

      const currentPassword = String(body.current_password || "");
      const newPassword = String(body.new_password || "");

      if (!currentPassword || currentPassword.length > 256) {
        return json({ error: "Enter your current password." }, 400);
      }

      if (!validPassword(newPassword)) {
        return json({
          error: "New password must contain at least 10 characters, uppercase and lowercase letters, and a number.",
        }, 400);
      }

      const { data: stored, error: storedError } = await db
        .from("portal_accounts")
        .select("password_hash,password_salt")
        .eq("id", auth.account.id)
        .maybeSingle();

      if (storedError) {
        console.error("Password verification lookup failed:", storedError.code);
        throw new Error("Could not verify the current password.");
      }

      if (!stored) {
        return json({ error: "Account not found." }, 404);
      }

      const currentHash = await passwordHash(currentPassword, stored.password_salt);
      if (!safeEqual(currentHash, stored.password_hash)) {
        return json({ error: "The current password is incorrect." }, 401);
      }

      if (currentPassword === newPassword) {
        return json({ error: "Choose a new password different from your current password." }, 400);
      }

      const newSalt = hex(randomBytes(16));
      const newHash = await passwordHash(newPassword, newSalt);

      const { error: updateError } = await db
        .from("portal_accounts")
        .update({ password_hash: newHash, password_salt: newSalt })
        .eq("id", auth.account.id);

      if (updateError) {
        console.error("Password update failed:", updateError.code);
        throw new Error("Could not update the password.");
      }

      // Keep the current session active, but revoke every other device/session.
      const { error: revokeError } = await db
        .from("portal_sessions")
        .delete()
        .eq("account_id", auth.account.id)
        .neq("id", auth.session.id);

      if (revokeError) {
        console.error("Other session revocation failed:", revokeError.code);
      }

      return json({ success: true, message: "Password updated successfully." });
    }

    // ------------------------------------
    // VERIFY SESSION
    // ------------------------------------

    if (action === "me") {
      const auth = await getSession(req);

      if (!auth) {
        return json({
          error:
            "Your session has expired. Please log in again.",
        }, 401);
      }

      return json({
        account: auth.account,
      });
    }

    // ------------------------------------
    // LOGOUT
    // ------------------------------------

    if (action === "logout") {
      const auth = await getSession(req);

      if (auth) {
        const { error } = await db
          .from("portal_sessions")
          .delete()
          .eq("id", auth.session.id);

        if (error) {
          throw new Error(
            "Could not end the login session.",
          );
        }
        // Explicit sign-out only; expired/closed browser sessions have no logout time.
        const { error: activityError } = await db.from("portal_accounts")
          .update({ last_logout_at: new Date().toISOString() })
          .eq("id", auth.account.id);
        if (activityError) console.error("Logout activity update failed:", activityError.code);
      }

      return json({
        success: true,
      });
    }

    return json({
      error: "Unknown action.",
    }, 400);

  } catch (error) {
    console.error("JOAT authentication error:", error);

    return json({
      error:
        error instanceof Error
          ? error.message
          : "An unexpected server error occurred.",
    }, 500);
  }
});
