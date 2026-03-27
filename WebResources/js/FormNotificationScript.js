/**
 * FormNotificationScript.js
 * Model-Driven App Form Script — Toast Notification on Record Save
 *
 * HOW IT WORKS:
 *  1. OnSave fires → starts polling the saved record via Xrm.WebApi.
 *  2. The Power Automate flow (Dataverse trigger) runs in the background and
 *     writes its result into two fields on the record:
 *       cr_notification_status  — "success" or "error"
 *       cr_notification_message — human-readable message
 *  3. Once the script detects a non-empty status, it shows the toast and
 *     clears both fields so the next save starts fresh.
 *
 * SETUP:
 *  1. Add columns cr_notification_status and cr_notification_message
 *     (single-line text) to your Dataverse table.
 *  2. Update STATUS_FIELD and MESSAGE_FIELD below to match the actual
 *     schema names of those columns.
 *  3. Upload this file as a JavaScript Web Resource.
 *  4. Add it to the form's Libraries and register OnSave → ToastNotification.onSave
 *     with "Pass execution context as first parameter" checked.
 *  5. In Power Automate, use a "When a row is modified" (Dataverse) trigger
 *     and write "success"/"error" into cr_notification_status at the end.
 *
 * TOAST COLORS:
 *  Green (#107C10) = flow wrote "success"
 *  Red   (#A4262C) = flow wrote "error"
 */

"use strict";

// ---------------------------------------------------------------------------
// CONFIGURATION — update schema names to match your Dataverse columns
// ---------------------------------------------------------------------------
var STATUS_FIELD  = "cr_notification_status";   // "success" | "error" | null
var MESSAGE_FIELD = "cr_notification_message";  // Display text for the toast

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

    var POLL_INTERVAL = 1500;                 // Check every 1.5 s
    var POLL_MAX      = 20;                   // Give up after 30 s (20 × 1.5 s)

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
        close.innerHTML = "&#10005;";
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

        toast.addEventListener("click", function () { _dismiss(toast); });
        document.body.appendChild(toast);

        var timer = setTimeout(function () { _dismiss(toast); }, DURATION_MS);
        toast.addEventListener("mouseenter", function () { clearTimeout(timer); });
        toast.addEventListener("mouseleave", function () {
            timer = setTimeout(function () { _dismiss(toast); }, DURATION_MS);
        });
    }

    // ---- Polling logic -----------------------------------------------------

    /**
     * _clearStatusFields — nulls out both notification fields on the record
     * so the next save starts with a clean slate.
     */
    function _clearStatusFields(entityName, recordId) {
        var patch = {};
        patch[STATUS_FIELD]  = null;
        patch[MESSAGE_FIELD] = null;
        Xrm.WebApi.updateRecord(entityName, recordId, patch)
            .catch(function (err) {
                console.warn("[ToastNotification] Could not clear status fields:", err);
            });
    }

    /**
     * _poll — repeatedly reads the record until the flow writes a status,
     * then shows the toast and clears the fields.
     *
     * @param {string} entityName
     * @param {string} recordId
     * @param {number} attempt   - current attempt count (starts at 0)
     */
    function _poll(entityName, recordId, attempt) {
        if (attempt >= POLL_MAX) {
            console.warn("[ToastNotification] Polling timed out after " +
                         POLL_MAX + " attempts — flow may still be running.");
            return;
        }

        var selectFields = "?$select=" + STATUS_FIELD + "," + MESSAGE_FIELD;

        Xrm.WebApi.retrieveRecord(entityName, recordId, selectFields)
            .then(function (result) {
                var status  = result[STATUS_FIELD];
                var message = result[MESSAGE_FIELD];

                console.log("[ToastNotification] Poll #" + (attempt + 1) +
                            " — status=" + (status || "(empty)"));

                if (status === "success" || status === "error") {
                    var msg = (message && message.trim())
                        ? message
                        : (status === "success"
                            ? "Record saved and processed successfully."
                            : "An error occurred while processing the record.");

                    showToast(msg, status);
                    _clearStatusFields(entityName, recordId);
                } else {
                    // Not ready yet — wait and try again
                    setTimeout(function () {
                        _poll(entityName, recordId, attempt + 1);
                    }, POLL_INTERVAL);
                }
            })
            .catch(function (err) {
                console.error("[ToastNotification] Polling error:", err);
                showToast("Could not read record status. Please check the flow.", "error");
            });
    }

    // ---- OnSave event handler ----------------------------------------------

    /**
     * onSave — wire this to the form's OnSave event.
     * Register with "Pass execution context as first parameter" checked.
     *
     * @param {Xrm.Events.SaveEventContext} executionContext
     */
    function onSave(executionContext) {
        console.log("[ToastNotification] onSave fired.");

        var eventArgs   = executionContext.getEventArgs();
        var formContext = executionContext.getFormContext();

        // Skip AutoSave (5) and dialog saves (58) — only respond to manual saves
        var saveMode = eventArgs.getSaveMode();
        console.log("[ToastNotification] saveMode=" + saveMode);
        var SKIP_MODES = { 5: true, 58: true };
        if (SKIP_MODES[saveMode]) {
            console.log("[ToastNotification] Skipping — AutoSave or dialog save.");
            return;
        }

        // Skip brand-new records — no stable ID until after first save
        var rawId = formContext.data.entity.getId();
        if (!rawId || rawId === "") {
            console.log("[ToastNotification] Skipping — new unsaved record (no ID yet).");
            return;
        }

        var recordId   = rawId.replace(/[{}]/g, "");
        var entityName = formContext.data.entity.getEntityName();

        console.log("[ToastNotification] Will start polling for flow result. " +
                    "recordId=" + recordId + " entityName=" + entityName);

        // Give Dataverse ~1 s to commit the row and give the flow time to
        // start, then begin polling for the status field the flow will write.
        setTimeout(function () {
            _poll(entityName, recordId, 0);
        }, 1000);
    }

    // ---- Expose public surface ---------------------------------------------
    return {
        onSave    : onSave,
        showToast : showToast   // exposed for ad-hoc testing from browser console
    };

}());
