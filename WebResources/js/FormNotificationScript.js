/**
 * FormNotificationScript.js
 * Model-Driven App Form Script — Toast Notification on Record Save
 *
 * HOW IT WORKS:
 *  1. OnSave fires → immediately shows a rotating INFO banner ("Processing…"),
 *     then starts polling the saved record via Xrm.WebApi.
 *  2. The Power Automate flow (Dataverse trigger) runs in the background and
 *     writes its result into two fields on the record:
 *       cr_notification_status  — "success" or "error"
 *       cr_notification_message — human-readable message
 *  3. FAST-POLL PHASE (0–30 s): polls every 1.5 s while rotating INFO banners
 *     cycle every 3 s to reassure the user the PA is still working.
 *  4. SLOW-POLL PHASE (30 s – 5 min): if the flow has not responded, rotating
 *     banners stop and a single persistent INFO banner is shown. The script
 *     continues polling every 10 s so a late result is still surfaced.
 *  5. Once the script detects a non-empty status it calls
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
    var POLL_INTERVAL = 1500;   // Fast-poll every 1.5 s
    var POLL_MAX      = 20;     // Give up fast-poll after 30 s  (20 × 1.5 s)

    // -- Working (in-progress) banner configuration -------------------------
    var WORKING_MESSAGES = [
        "Processing your request\u2026",
        "Power Automate flow is running, please wait\u2026",
        "Updating your record\u2026",
        "Almost there, just a moment\u2026",
        "Still working, thank you for your patience\u2026"
    ];
    var WORKING_MSG_INTERVAL = 3000;  // Rotate message every 3 s

    // -- Slow-poll phase (kicks in after fast-poll times out) ---------------
    var SLOW_POLL_INTERVAL = 10000;  // Re-check every 10 s
    var SLOW_POLL_MAX      = 30;     // Give up after 300 s (5 min)
    var SLOW_POLL_MSG      = "The PA flow is still running in the background, please wait\u2026";

    // -- In-progress banner state -------------------------------------------
    var _workingNotifId     = null;   // Xrm notification ID of the current banner
    var _workingTimerHandle = null;   // setTimeout handle for next rotation tick
    var _workingGeneration  = 0;      // Bumped by _stopWorking(); async callbacks self-cancel if stale
    var _workingMsgIndex    = 0;      // Next index into WORKING_MESSAGES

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
        var level = (type === "error") ? 2 : 1;

        Xrm.App.addGlobalNotification({
            type            : 2,
            level           : level,
            message         : message,
            showCloseButton : true
        }).then(function (notificationId) {
            console.log("[ToastNotification] Banner shown. id=" + notificationId);
            setTimeout(function () {
                Xrm.App.clearGlobalNotification(notificationId)
                    .catch(function () { /* already dismissed by user — ignore */ });
            }, DURATION_MS);
        }).catch(function (err) {
            console.error("[ToastNotification] addGlobalNotification failed:", err);
        });
    }

    // ---- In-progress (working) banner functions ----------------------------

    /**
     * _showNextWorkingMessage(generation)
     *
     * Core rotation engine. Clears the previous working banner (if any),
     * adds the next message from WORKING_MESSAGES, stores the new ID, and
     * schedules the following tick. Guards against stale calls using the
     * generation counter so race conditions between async Xrm calls and
     * _stopWorking() are handled safely.
     */
    function _showNextWorkingMessage(generation) {
        if (generation !== _workingGeneration) { return; }

        var msg = WORKING_MESSAGES[_workingMsgIndex % WORKING_MESSAGES.length];
        _workingMsgIndex = _workingMsgIndex + 1;

        // Clear existing banner first (if any), then add the new one
        var clearPromise = (_workingNotifId !== null)
            ? Xrm.App.clearGlobalNotification(_workingNotifId)
            : Promise.resolve();

        _workingNotifId = null;  // Null optimistically; prevents double-clear

        clearPromise
            .catch(function () { /* banner already gone — ignore */ })
            .then(function () {
                if (generation !== _workingGeneration) { return; }

                return Xrm.App.addGlobalNotification({
                    type            : 2,
                    level           : 4,      // INFO (blue)
                    message         : msg,
                    showCloseButton : false   // User cannot dismiss working banner
                });
            })
            .then(function (notifId) {
                if (notifId === undefined) { return; }  // Guard returned early above

                if (generation !== _workingGeneration) {
                    // Flow finished while addGlobalNotification was in flight —
                    // immediately remove the banner we just created
                    Xrm.App.clearGlobalNotification(notifId)
                        .catch(function () {});
                    return;
                }

                _workingNotifId = notifId;
                _workingTimerHandle = setTimeout(function () {
                    _workingTimerHandle = null;
                    _showNextWorkingMessage(generation);
                }, WORKING_MSG_INTERVAL);
            })
            .catch(function (err) {
                console.warn("[ToastNotification] Working banner add failed:", err);
                // Reschedule so the user is not left with no feedback
                if (generation === _workingGeneration) {
                    _workingTimerHandle = setTimeout(function () {
                        _workingTimerHandle = null;
                        _showNextWorkingMessage(generation);
                    }, WORKING_MSG_INTERVAL);
                }
            });
    }

    /**
     * _startWorking()
     *
     * Begins the rotating in-progress banners. Bumps the generation to
     * invalidate any banners from a previous save session, resets the
     * message index, and kicks off the first banner immediately.
     */
    function _startWorking() {
        _workingMsgIndex    = 0;
        _workingGeneration  = _workingGeneration + 1;

        if (_workingTimerHandle !== null) {
            clearTimeout(_workingTimerHandle);
            _workingTimerHandle = null;
        }

        _showNextWorkingMessage(_workingGeneration);
    }

    /**
     * _stopWorking()
     *
     * Stops all rotating banners and clears the currently visible one.
     * Bumping the generation makes every in-flight async callback inert.
     * The clearGlobalNotification call is fire-and-forget; showToast
     * will independently add the success/error banner right after.
     */
    function _stopWorking() {
        _workingGeneration = _workingGeneration + 1;

        if (_workingTimerHandle !== null) {
            clearTimeout(_workingTimerHandle);
            _workingTimerHandle = null;
        }

        if (_workingNotifId !== null) {
            var idToRemove = _workingNotifId;
            _workingNotifId = null;
            Xrm.App.clearGlobalNotification(idToRemove)
                .catch(function () { /* already gone — ignore */ });
        }
    }

    // ---- Slow-poll phase ---------------------------------------------------

    /**
     * _showSlowPollBanner()
     *
     * Shows the persistent "still running" INFO banner for the slow-poll
     * phase. Only adds a new banner if one is not already on screen.
     */
    function _showSlowPollBanner() {
        if (_workingNotifId !== null) { return; }  // Banner already visible

        Xrm.App.addGlobalNotification({
            type            : 2,
            level           : 4,      // INFO (blue)
            message         : SLOW_POLL_MSG,
            showCloseButton : false
        }).then(function (notifId) {
            // Only store if _stopWorking() hasn't already been called
            if (_workingNotifId === null) {
                _workingNotifId = notifId;
            } else {
                Xrm.App.clearGlobalNotification(notifId)
                    .catch(function () {});
            }
        }).catch(function (err) {
            console.warn("[ToastNotification] Slow-poll banner add failed:", err);
        });
    }

    /**
     * _slowPoll(entityName, recordId, attempt)
     *
     * Called when the fast-poll window expires. Shows a single persistent
     * INFO banner and polls every SLOW_POLL_INTERVAL until the flow writes
     * a result or SLOW_POLL_MAX attempts are exhausted (~5 min).
     */
    function _slowPoll(entityName, recordId, attempt) {
        if (attempt >= SLOW_POLL_MAX) {
            console.warn("[ToastNotification] Slow-poll timed out after " +
                         SLOW_POLL_MAX + " attempts — flow did not complete.");
            _stopWorking();
            showToast("The background process did not complete. Please contact your administrator.", "error");
            return;
        }

        _showSlowPollBanner();

        console.log("[ToastNotification] Slow-poll #" + (attempt + 1) + " scheduled.");

        setTimeout(function () {
            var selectFields = "?$select=" + STATUS_FIELD + "," + MESSAGE_FIELD;

            Xrm.WebApi.retrieveRecord(entityName, recordId, selectFields)
                .then(function (result) {
                    var status  = result[STATUS_FIELD];
                    var message = result[MESSAGE_FIELD];

                    console.log("[ToastNotification] Slow-poll #" + (attempt + 1) +
                                " — status=" + (status || "(empty)"));

                    if (status === "success" || status === "error") {
                        var msg = (message && message.trim())
                            ? message
                            : (status === "success"
                                ? "Record saved and processed successfully."
                                : "An error occurred while processing the record.");

                        _stopWorking();
                        showToast(msg, status);
                        _clearStatusFields(entityName, recordId);
                    } else {
                        _slowPoll(entityName, recordId, attempt + 1);
                    }
                })
                .catch(function (err) {
                    console.error("[ToastNotification] Slow-poll fetch error:", err);
                    _stopWorking();
                    showToast("Could not read record status. Please check the flow.", "error");
                });
        }, SLOW_POLL_INTERVAL);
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
     * _poll — fast-poll phase. Repeatedly reads the record every POLL_INTERVAL
     * until the flow writes a status or POLL_MAX attempts are reached, at which
     * point the slow-poll phase begins.
     *
     * @param {string} entityName
     * @param {string} recordId
     * @param {number} attempt - current attempt count (starts at 0)
     */
    function _poll(entityName, recordId, attempt) {
        if (attempt >= POLL_MAX) {
            console.warn("[ToastNotification] Fast-poll timed out after " +
                         POLL_MAX + " attempts — switching to slow-poll phase.");
            _stopWorking();
            _slowPoll(entityName, recordId, 0);
            return;
        }

        var selectFields = "?$select=" + STATUS_FIELD + "," + MESSAGE_FIELD;

        Xrm.WebApi.retrieveRecord(entityName, recordId, selectFields)
            .then(function (result) {
                var status  = result[STATUS_FIELD];
                var message = result[MESSAGE_FIELD];

                console.log("[ToastNotification] Fast-poll #" + (attempt + 1) +
                            " — status=" + (status || "(empty)"));

                if (status === "success" || status === "error") {
                    var msg = (message && message.trim())
                        ? message
                        : (status === "success"
                            ? "Record saved and processed successfully."
                            : "An error occurred while processing the record.");

                    _stopWorking();
                    showToast(msg, status);
                    _clearStatusFields(entityName, recordId);
                } else {
                    setTimeout(function () {
                        _poll(entityName, recordId, attempt + 1);
                    }, POLL_INTERVAL);
                }
            })
            .catch(function (err) {
                console.error("[ToastNotification] Fast-poll error:", err);
                _stopWorking();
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

        // Show rotating in-progress banners immediately so the user knows
        // the PA flow has been triggered and is working.
        _startWorking();

        // Give Dataverse ~1 s to commit the row and give the flow time to
        // start, then begin fast-polling for the status field the flow writes.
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
