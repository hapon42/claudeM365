/**
 * FormNotificationScript.js
 * Model-Driven App Form Script — Toast Notification on Record Save
 *
 * SETUP:
 *  1. Upload this file as a JavaScript Web Resource (e.g. new_FormNotificationScript).
 *  2. Add it to your form's Form Libraries.
 *  3. Add an OnSave event handler pointing to:  ToastNotification.onSave
 *  4. Set FLOW_TRIGGER_URL below to your Power Automate HTTP trigger URL.
 *
 * TOAST COLORS:
 *  Green (#107C10) = Flow completed successfully
 *  Red   (#A4262C) = Flow returned an error or HTTP call failed
 */

"use strict";

// ---------------------------------------------------------------------------
// CONFIGURATION — update this URL after importing the SaveNotificationFlow
// ---------------------------------------------------------------------------
var FLOW_TRIGGER_URL = "YOUR_POWER_AUTOMATE_HTTP_TRIGGER_URL_HERE";

// ---------------------------------------------------------------------------
// ToastNotification namespace
// ---------------------------------------------------------------------------
var ToastNotification = (function () {

    // ---- Private constants -------------------------------------------------

    var TOAST_ID      = "mda-toast-notification";
    var STYLE_ID      = "mda-toast-keyframes";
    var Z_INDEX       = 2147483647;           // Sit on top of MDA chrome
    var DURATION_MS   = 6000;                 // Auto-dismiss after 6 s
    var SLIDE_MS      = 300;                  // Slide-in / slide-out animation

    var STYLES = {
        success: {
            background : "#107C10",           // Microsoft fluent green
            border     : "#0B5C0B",
            icon       : "✔"
        },
        error: {
            background : "#A4262C",           // Microsoft fluent red
            border     : "#740912",
            icon       : "✖"
        }
    };

    // ---- Private helpers ---------------------------------------------------

    /** Inject keyframe CSS once into the page head. */
    function _ensureKeyframes() {
        if (document.getElementById(STYLE_ID)) { return; }
        var s = document.createElement("style");
        s.id = STYLE_ID;
        s.textContent =
            "@keyframes mda-slideIn {"  +
            "  from { transform: translateX(110%); opacity: 0; }" +
            "  to   { transform: translateX(0);    opacity: 1; }" +
            "}" +
            "@keyframes mda-slideOut {" +
            "  from { transform: translateX(0);    opacity: 1; }" +
            "  to   { transform: translateX(110%); opacity: 0; }" +
            "}";
        document.head.appendChild(s);
    }

    /** Remove the active toast with a slide-out animation. */
    function _dismiss(el) {
        if (!el || !el.parentNode) { return; }
        el.style.animation = "mda-slideOut " + SLIDE_MS + "ms ease-in forwards";
        setTimeout(function () {
            if (el && el.parentNode) { el.parentNode.removeChild(el); }
        }, SLIDE_MS);
    }

    // ---- Public API --------------------------------------------------------

    /**
     * showToast(message, type)
     * @param {string} message  - Text to display
     * @param {string} type     - "success" | "error"
     */
    function showToast(message, type) {
        _ensureKeyframes();

        // Remove any existing toast first
        var existing = document.getElementById(TOAST_ID);
        if (existing) { existing.parentNode.removeChild(existing); }

        var cfg = STYLES[type] || STYLES.success;

        // Build the toast element
        var toast = document.createElement("div");
        toast.id = TOAST_ID;
        toast.setAttribute("role", "alert");
        toast.setAttribute("aria-live", "assertive");

        // Inline styles keep this self-contained (no external CSS file needed)
        toast.style.cssText = [
            "position:fixed",
            "top:72px",                       // Below MDA top nav bar
            "right:24px",
            "z-index:" + Z_INDEX,
            "display:flex",
            "align-items:flex-start",
            "gap:10px",
            "min-width:280px",
            "max-width:420px",
            "padding:14px 16px",
            "border-radius:4px",
            "border-left:5px solid " + cfg.border,
            "background:" + cfg.background,
            "color:#ffffff",
            "font-family:'Segoe UI',Tahoma,sans-serif",
            "font-size:14px",
            "line-height:1.4",
            "box-shadow:0 4px 16px rgba(0,0,0,0.35)",
            "cursor:pointer",
            "animation:mda-slideIn " + SLIDE_MS + "ms ease-out"
        ].join(";");

        // Icon column
        var icon = document.createElement("span");
        icon.style.cssText = "font-size:18px;flex-shrink:0;margin-top:1px";
        icon.textContent = cfg.icon;

        // Message column
        var text = document.createElement("span");
        text.style.cssText = "flex:1;word-break:break-word";
        text.textContent = message;

        // Close button
        var close = document.createElement("button");
        close.innerHTML = "&#10005;";         // ✕
        close.setAttribute("aria-label", "Dismiss notification");
        close.style.cssText = [
            "background:transparent",
            "border:none",
            "color:#ffffff",
            "font-size:14px",
            "cursor:pointer",
            "padding:0",
            "margin-left:4px",
            "opacity:0.8",
            "flex-shrink:0"
        ].join(";");
        close.addEventListener("click", function (e) {
            e.stopPropagation();
            _dismiss(toast);
        });

        toast.appendChild(icon);
        toast.appendChild(text);
        toast.appendChild(close);

        // Click anywhere on toast also dismisses it
        toast.addEventListener("click", function () { _dismiss(toast); });

        document.body.appendChild(toast);

        // Auto-dismiss
        var timer = setTimeout(function () { _dismiss(toast); }, DURATION_MS);

        // Pause auto-dismiss while hovering
        toast.addEventListener("mouseenter", function () { clearTimeout(timer); });
        toast.addEventListener("mouseleave", function () {
            timer = setTimeout(function () { _dismiss(toast); }, DURATION_MS);
        });
    }

    // ---- Flow caller -------------------------------------------------------

    /**
     * callFlow(recordId, entityName)
     * POSTs to the Power Automate HTTP trigger and shows the appropriate toast.
     */
    function callFlow(recordId, entityName) {
        if (!FLOW_TRIGGER_URL || FLOW_TRIGGER_URL.indexOf("YOUR_POWER_AUTOMATE") !== -1) {
            console.error("[ToastNotification] FLOW_TRIGGER_URL is not configured. " +
                          "Open the web resource and replace the placeholder URL.");
            showToast("Flow URL is not configured. Contact your administrator.", "error");
            return;
        }

        console.log("[ToastNotification] Calling flow. recordId=" + recordId +
                    " entityName=" + entityName);

        var payload = JSON.stringify({
            recordId   : recordId,
            entityName : entityName
        });

        fetch(FLOW_TRIGGER_URL, {
            method  : "POST",
            headers : { "Content-Type": "application/json" },
            body    : payload
        })
        .then(function (response) {
            console.log("[ToastNotification] Flow responded with HTTP " + response.status);
            // Power Automate HTTP triggers return 202 Accepted for async,
            // or 200 OK with a body when using Request/Response action.
            if (!response.ok) {
                return response.text().then(function (body) {
                    throw new Error("HTTP " + response.status + (body ? ": " + body : ""));
                });
            }
            // Try to parse JSON body for a custom message from the flow
            return response.text().then(function (body) {
                console.log("[ToastNotification] Flow response body:", body);
                if (!body) { return null; }
                try { return JSON.parse(body); } catch (e) { return null; }
            });
        })
        .then(function (data) {
            var msg = (data && data.message)
                ? data.message
                : "Record saved and processed successfully.";
            showToast(msg, "success");
        })
        .catch(function (err) {
            console.error("[ToastNotification] Flow call failed:", err);
            var msg = "An error occurred while processing the record. " +
                      (err && err.message ? "(" + err.message + ")" : "");
            showToast(msg, "error");
        });
    }

    // ---- OnSave event handler ----------------------------------------------

    /**
     * onSave — wire this to the form's OnSave event.
     *
     * The handler intentionally does NOT block the save.  The flow is called
     * after a short delay so the record is fully committed in Dataverse before
     * the flow reads it.
     *
     * @param {Xrm.Events.SaveEventContext} executionContext
     */
    function onSave(executionContext) {
        console.log("[ToastNotification] onSave fired.");

        var eventArgs   = executionContext.getEventArgs();
        var formContext = executionContext.getFormContext();

        // Abort for special save modes where we don't want to trigger the flow:
        // 5  = AutoSave, 58 = MainFormDialogSave — keep only manual saves
        var saveMode = eventArgs.getSaveMode();
        console.log("[ToastNotification] saveMode=" + saveMode);
        var SKIP_MODES = { 5: true, 58: true };
        if (SKIP_MODES[saveMode]) {
            console.log("[ToastNotification] Skipping — AutoSave or dialog save.");
            return;
        }

        // Skip new (unsaved) records — they have no stable GUID yet
        var rawId = formContext.data.entity.getId();
        if (!rawId || rawId === "") {
            console.log("[ToastNotification] Skipping — new unsaved record (no ID yet).");
            return;
        }

        // Normalise the GUID (strip surrounding braces if present)
        var recordId   = rawId.replace(/[{}]/g, "");
        var entityName = formContext.data.entity.getEntityName();

        console.log("[ToastNotification] Scheduling flow call in 500 ms. " +
                    "recordId=" + recordId + " entityName=" + entityName);

        // Delay slightly so Dataverse finishes committing the record before
        // the flow reads it.  500 ms is usually sufficient.
        setTimeout(function () {
            callFlow(recordId, entityName);
        }, 500);
    }

    // ---- Expose public surface ---------------------------------------------
    return {
        onSave    : onSave,
        showToast : showToast   // exposed for ad-hoc testing from browser console
    };

}());
