"use strict";

/*
 * JOAT Post Portal
 * Shared application services
 */

window.JOAT = (() => {

    const SUPABASE_URL =
        "https://vuyzyccmfywigxwbznjx.supabase.co";

    const SUPABASE_KEY =
        "sb_publishable_-nbbmWaQzCvgDpRf96d5Wg_o9rmJABw";

    const AUTH_ENDPOINT =
        `${SUPABASE_URL}/functions/v1/joat-auth`;

    const SESSION_KEY = "joat_session";
    const EXPIRY_KEY = "joat_session_expiry";

    function sessionStore() {
        return typeof localStorage !== "undefined" ? localStorage : sessionStorage;
    }

    // ----------------------------------------
    // SESSION MANAGEMENT
    // ----------------------------------------

    function getToken() {
        const saved = sessionStore().getItem(SESSION_KEY);
        if (saved) return saved;
        // Preserve a currently logged-in session when upgrading this portal.
        const legacy = sessionStorage.getItem(SESSION_KEY);
        const legacyExpiry = sessionStorage.getItem(EXPIRY_KEY);
        if (legacy && legacyExpiry) {
            sessionStore().setItem(SESSION_KEY, legacy);
            sessionStore().setItem(EXPIRY_KEY, legacyExpiry);
            sessionStorage.removeItem(SESSION_KEY);
            sessionStorage.removeItem(EXPIRY_KEY);
            return legacy;
        }
        return "";
    }

    function clearSession() {
        sessionStore().removeItem(SESSION_KEY);
        sessionStore().removeItem(EXPIRY_KEY);
    }

    function normaliseExpiry(expiresAt) {

        if (
            expiresAt === null ||
            expiresAt === undefined ||
            expiresAt === ""
        ) {
            return null;
        }

        let expiry;

        if (
            typeof expiresAt === "number" ||
            /^\d+(\.\d+)?$/.test(String(expiresAt))
        ) {
            expiry = Number(expiresAt);

            if (expiry > 0 && expiry < 100000000000) {
                expiry *= 1000;
            }

        } else {
            expiry = Date.parse(expiresAt);
        }

        return Number.isFinite(expiry) && expiry > 0
            ? expiry
            : null;
    }

    function saveSession(token, expiresAt) {

        if (!token || typeof token !== "string") {
            throw new Error(
                "The server did not return a valid session token."
            );
        }

        const expiry = normaliseExpiry(expiresAt);

        if (!expiry) {
            throw new Error(
                "The server did not return a valid session expiry."
            );
        }

        if (expiry <= Date.now()) {
            throw new Error(
                "The session has already expired."
            );
        }

        sessionStore().setItem(SESSION_KEY, token);

        sessionStore().setItem(
            EXPIRY_KEY,
            String(expiry)
        );
    }

    function sessionExpired() {

        const storedExpiry =
            sessionStore().getItem(EXPIRY_KEY);

        const expiry = normaliseExpiry(storedExpiry);

        if (!expiry) {
            return true;
        }

        return Date.now() >= expiry;
    }

    // ----------------------------------------
    // HTTP REQUEST HANDLING
    // ----------------------------------------

    async function request(url, options = {}) {

        const headers = {
            apikey: SUPABASE_KEY,
            ...(options.headers || {})
        };

        let response;

        try {
            response = await fetch(url, {
                ...options,
                headers
            });
        } catch (error) {
            const networkError = new Error(
                "Unable to connect to the portal. Check your internet connection and try again."
            );
            networkError.code = "NETWORK_ERROR";
            networkError.cause = error;
            throw networkError;
        }

        let result = {};

        try {
            result = await response.json();
        } catch {
            result = {};
        }

        if (!response.ok) {

            const errorMessage =
                result.error ||
                result.message ||
                result.msg ||
                `Request failed with HTTP ${response.status}.`;

            const httpError = new Error(errorMessage);
            httpError.status = response.status;
            throw httpError;
        }

        return result;
    }

    // ----------------------------------------
    // AUTHENTICATION API
    // ----------------------------------------

    async function auth(action, payload = {}) {

        if (!action || typeof action !== "string") {
            throw new Error(
                "A valid authentication action is required."
            );
        }

        const token = getToken();

        return request(AUTH_ENDPOINT, {

            method: "POST",

            headers: {
                "Content-Type": "application/json",

                ...(token
                    ? {
                        Authorization: `Bearer ${token}`
                    }
                    : {})
            },

            body: JSON.stringify({
                action,
                ...payload
            })
        });
    }

    // ----------------------------------------
    // MESSAGE DISPLAY
    // ----------------------------------------

    function showMessage(message, type = "info") {

        const element =
            document.getElementById("message");

        if (!element) return;

        element.textContent = String(message ?? "");
        element.dataset.type = type;
    }

    // ----------------------------------------
    // LOGIN PROTECTION
    // ----------------------------------------

    function requireLogin() {

        const token = getToken();

        if (!token) {

            alert(
                "Login session error: No session token was saved."
            );

            clearSession();
            window.location.replace("login.html");

            return false;
        }

        if (sessionExpired()) {

            alert(
                "Login session error: Session expiry is missing or expired."
            );

            clearSession();
            window.location.replace("login.html");

            return false;
        }

        return true;
    }

    async function verifySession() {

        if (!requireLogin()) {
            return null;
        }

        try {
            const result = await auth("me");

            if (!result || result.error) {
                throw new Error("Invalid session response.");
            }

            return result;

        } catch (error) {
            const message = error?.message || "Session verification failed.";

            if (
                error?.status === 401 ||
                error?.status === 403
            ) {
                clearSession();
                window.location.replace("login.html");
                return null;
            }

            showMessage(
                error?.code === "NETWORK_ERROR"
                    ? message
                    : "The portal server is temporarily unavailable. Your login has been preserved. Please try again.",
                "error"
            );

            return null;
        }
    }

    // ----------------------------------------
    // LOGOUT
    // ----------------------------------------

    function logout() {

        const token = getToken();

        clearSession();

        if (token) {

            request(AUTH_ENDPOINT, {

                method: "POST",

                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },

                body: JSON.stringify({
                    action: "logout"
                })

            }).catch(() => {});
        }

        window.location.replace("login.html");
    }

    // ----------------------------------------
    // FILE SIZE FORMATTING
    // ----------------------------------------

    function formatBytes(bytes) {

        const value = Number(bytes);

        if (!Number.isFinite(value) || value < 0) {
            return "0 B";
        }

        if (value < 1024) {
            return `${value} B`;
        }

        const units = ["KB", "MB", "GB", "TB"];

        let size = value / 1024;
        let index = 0;

        while (
            size >= 1024 &&
            index < units.length - 1
        ) {
            size /= 1024;
            index++;
        }

        return `${size.toFixed(2)} ${units[index]}`;
    }

    // ----------------------------------------
    // HTML OUTPUT PROTECTION
    // ----------------------------------------

    function escapeHTML(value) {

        return String(value ?? "").replace(
            /[&<>"']/g,
            character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]
        );
    }

    // ----------------------------------------
    // PUBLIC APPLICATION SERVICES
    // ----------------------------------------

    return Object.freeze({

        SUPABASE_URL,
        SUPABASE_KEY,

        getToken,
        clearSession,
        saveSession,
        sessionExpired,

        auth,
        request,

        showMessage,

        requireLogin,
        verifySession,
        logout,

        formatBytes,
        escapeHTML

    });

})();