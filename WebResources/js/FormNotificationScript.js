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
 *  3. Once the script detects a non-empty status it calls
 *     Xrm.App.addGlobalNotification, which renders the banner in the MDA
 *     app shell (above the form, outside any iframe), then clears both
 *     fields so the next save starts fresh.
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
 * NOTIFICATION LEVELS (Xrm.App.addGlobalNotification):
 *  1 = SUCCESS  (green banner)
 *  2 = ERROR    (red banner)
 *  3 = WARNING  (yellow banner)
 *  4 = INFO     (blue banner)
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

    var DURATION_MS   = 6000;   // Auto-dismiss after 6 s
    var POLL_INTERVAL = 1500;   // Poll every 1.5 s
    var POLL_MAX      = 20;     // Give up after 30 s  (20 × 1.5 s)

    // ---- Notification display ----------------------------------------------

    /**
     * showToast(message, type)
     *
     * Uses Xrm.App.addGlobalNotification so the banner renders in the MDA
     * app shell — correctly visible regardless of iframe nesting.
     *
     * @param {string} message - Text to display
     * @param {string} type    - "success" | "error"
     */
    function showToast(message, type) {
        // Map our type string to the Xrm notification level
        // 1 = SUCCESS (green), 2 = ERROR (red)
        var level = (type === "error") ? 2 : 1;

        Xrm.App.addGlobalNotification({
            type            : 2,        // 2 = notification (required constant)
            level           : level,
            message         : message,
            showCloseButton : true
        }).then(function (notificationId) {
            console.log("[ToastNotification] Banner shown. id=" + notificationId);
            // Auto-dismiss after DURATION_MS
            setTimeout(function () {
                Xrm.App.clearGlobalNotification(notificationId)
                    .catch(function () { /* already dismissed by user — ignore */ });
            }, DURATION_MS);
        }).catch(function (err) {
            console.error("[ToastNotification] addGlobalNotification failed:", err);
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
     * then shows the banner and clears the fields.
     *
     * @param {string} entityName
     * @param {string} recordId
     * @param {number} attempt - current attempt count (starts at 0)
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

        // Skip AutoSave (5) and dialog saves (58) — respond to manual saves only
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
