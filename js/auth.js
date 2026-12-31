
"use strict";

const SUPABASE_URL =
  "https://vuyzyccmfywigxwbznjx.supabase.co";

const SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_-nbbmWaQzCvgDpRf96d5Wg_o9rmJABw";

const AUTH_ENDPOINT =
  `${SUPABASE_URL}/functions/v1/joat-auth`;

const SESSION_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

// ----------------------------------------
// AUTHENTICATION REQUEST
// ----------------------------------------

async function callAuth(action, payload = {}, token = "") {
  const headers = {
    "Content-Type": "application/json",
    "apikey": SUPABASE_PUBLISHABLE_KEY
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(AUTH_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({ action, ...payload })
    });
  } catch (cause) {
    const error = new Error(
      "Unable to connect to the portal. Check your internet connection and try again."
    );
    error.code = "NETWORK_ERROR";
    error.cause = cause;
    throw error;
  }

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      result.error || result.message || `Request failed (${response.status}).`
    );
    error.status = response.status;
    throw error;
  }

  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("The server returned an invalid response.");
  }

  return result;
}

// ----------------------------------------
// SESSION EXPIRY
// ----------------------------------------

function normaliseLoginExpiry(value) {
  if (value === null || value === undefined || value === "") {
    throw new Error("The server did not return a session expiry.");
  }

  let expiry;

  if (typeof value === "number") {
    expiry = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();

    expiry = /^\d+(\.\d+)?$/.test(trimmed)
      ? Number(trimmed)
      : Date.parse(trimmed);
  } else {
    throw new Error("The server returned an unsupported session expiry.");
  }

  if (!Number.isFinite(expiry) || expiry <= 0) {
    throw new Error("The server returned an invalid session expiry.");
  }

  if (expiry < 100000000000) {
    expiry *= 1000;
  }

  return expiry;
}

// ----------------------------------------
// REGISTRATION
// ----------------------------------------

const registerForm = document.getElementById("register");

if (registerForm) {
  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const message = document.getElementById("message");
    const button = registerForm.querySelector('button[type="submit"]');

    const name = registerForm.elements.name.value.trim();
    const ref = registerForm.elements.ref.value.trim();
    const password = registerForm.elements.password.value;
    const confirm = registerForm.elements.confirm.value;
    const agree = registerForm.elements.agree.checked;

    message.textContent = "";

    if (!name || !ref || !password) {
      message.textContent = "Please complete all required fields.";
      return;
    }

    if (password !== confirm) {
      message.textContent = "Passwords do not match.";
      return;
    }

    if (
      password.length < 10 ||
      password.length > 256 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password)
    ) {
      message.textContent =
        "Password must contain at least 10 characters, uppercase and lowercase letters, and a number.";
      return;
    }

    if (!agree) {
      message.textContent = "Please accept the registration agreement.";
      return;
    }

    button.disabled = true;
    button.textContent = "Creating Account...";

    try {
      await callAuth("register", {
        name,
        ref,
        password,
        agree: true
      });

      message.textContent =
        "Account created successfully. You can now log in.";

      registerForm.reset();

      setTimeout(() => {
        window.location.href = "login.html";
      }, 1800);

    } catch (error) {
      message.textContent = error.message || "Registration failed.";

    } finally {
      button.disabled = false;
      button.textContent = "Create Account";
    }
  });
}

// ----------------------------------------
// LOGIN
// ----------------------------------------

const loginForm = document.getElementById("login");

if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const message = document.getElementById("message");
    const button = loginForm.querySelector('button[type="submit"]');

    const ref = loginForm.elements.ref.value.trim();
    const password = loginForm.elements.password.value;

    message.textContent = "";

    if (!ref || !password) {
      message.textContent =
        "Please enter your Reference ID and password.";
      return;
    }

    button.disabled = true;
    button.textContent = "Signing in...";

    try {
      if (
        !window.JOAT ||
        typeof window.JOAT.saveSession !== "function" ||
        typeof window.JOAT.sessionExpired !== "function"
      ) {
        throw new Error(
          "Portal services could not load. Refresh the page."
        );
      }

      const result = await callAuth("login", { ref, password });

      if (
        typeof result.token !== "string" ||
        !result.token.trim()
      ) {
        throw new Error(
          "Login response did not contain a valid session."
        );
      }

      // Parse the server expiry, but do not compare
      // absolute timestamps from different clocks.
      normaliseLoginExpiry(result.expires_at);

      // Use a local relative timer for the browser.
      // The server still validates the actual session.
      const localExpiry = Date.now() + SESSION_DURATION_MS;

      window.JOAT.saveSession(
        result.token,
        localExpiry
      );

      if (window.JOAT.sessionExpired()) {
        throw new Error(
          "The saved login session could not be validated."
        );
      }

      message.textContent =
        "Login successful. Opening portal...";

      window.location.replace("dashboard.html");

    } catch (error) {
      message.textContent =
        error.message || "Login failed. Please try again.";

      button.disabled = false;
      button.textContent = "Login";
    }
  });
}
