/* =========================================================
   CENTRALIZED TIMER CONFIGURATION
   TEST_MODE = true  → Demonstration mode: 2-minute focus (120s) / 20-second break
   TEST_MODE = false → Normal mode: 20-minute focus (1200s) / 20-second break
   ========================================================= */

const TEST_MODE = true;

const TIMER_CONFIG = Object.freeze({
    normal: Object.freeze({
        focusSeconds: 20 * 60,
        breakSeconds: 20
    }),
    demo: Object.freeze({
        focusSeconds: 2 * 60,
        breakSeconds: 20
    })
});

const ACTIVE_TIMER_CONFIG = TEST_MODE
    ? TIMER_CONFIG.demo
    : TIMER_CONFIG.normal;

if (typeof window !== "undefined") {
    window.FOCUSGUARD_TIMER_CONFIG = {
        TEST_MODE,
        TIMER_CONFIG,
        ACTIVE_TIMER_CONFIG
    };
}

/* =========================================================
   BREAK TRACKER CALCULATION ENGINE
   ========================================================= */

function normalizeBreakType(type) {
    if (typeof type !== "string") return null;
    const normalized = type.trim().toLowerCase();

    if (normalized === "automatic" || normalized === "auto") {
        return "automatic";
    }
    if (normalized === "manual") {
        return "manual";
    }
    return null;
}

function normalizeBreakStatus(status) {
    if (typeof status !== "string") return null;
    const normalized = status.trim().toLowerCase();

    if (normalized === "completed" || normalized === "complete") {
        return "completed";
    }
    if (normalized === "extended") {
        return "extended";
    }
    if (normalized === "skipped" || normalized === "skip") {
        return "skipped";
    }
    if (normalized === "postponed" || normalized === "postpone") {
        return "postponed";
    }
    if (
        normalized === "pending" ||
        normalized === "in_progress" ||
        normalized === "active"
    ) {
        return "pending";
    }
    if (
        normalized === "cancelled" ||
        normalized === "canceled" ||
        normalized === "incomplete" ||
        normalized === "aborted"
    ) {
        return "cancelled";
    }
    return null;
}

function normalizePositiveInteger(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.floor(num);
}

function normalizeBreakRecord(rawRecord) {
    if (!rawRecord || typeof rawRecord !== "object") return null;
    if (rawRecord.isTestData === true || rawRecord.dataTag === "TEST DATA") {
        return null;
    }

    const type = normalizeBreakType(rawRecord.type || rawRecord.breakType);
    const status = normalizeBreakStatus(rawRecord.status);

    if (!type || !status) return null;

    const rawId = rawRecord.id ?? rawRecord.breakId ?? rawRecord.recordId;
    const id =
        rawId !== undefined && rawId !== null && String(rawId).trim() !== ""
            ? String(rawId).trim()
            : null;

    const breakNumber = normalizePositiveInteger(rawRecord.breakNumber);

    const extensionsCount = Math.max(
        0,
        Math.floor(Number(rawRecord.extensionsCount) || 0)
    );
    const extended =
        Boolean(rawRecord.extended) ||
        status === "extended" ||
        extensionsCount > 0;

    const normalizedRecord = {
        id,
        breakNumber,
        type,
        status: status === "extended" ? "completed" : status,
        extended,
        extensionsCount: extended ? Math.max(1, extensionsCount) : 0,
        feedbackId:
            typeof rawRecord.feedbackId === "string" &&
            rawRecord.feedbackId.trim() !== ""
                ? rawRecord.feedbackId.trim()
                : null,
        createdAt:
            typeof rawRecord.createdAt === "string" ? rawRecord.createdAt : "",
        resolvedAt:
            typeof rawRecord.resolvedAt === "string"
                ? rawRecord.resolvedAt
                : null,
        legacy: Boolean(rawRecord.legacy)
    };

    if (rawRecord.isSampleData === true || rawRecord.dataTag === "DEMO DATA") {
        normalizedRecord.isSampleData = true;
        normalizedRecord.dataTag = "DEMO DATA";
    }

    return normalizedRecord;
}

function mergeDuplicateBreakRecord(existing, incoming) {
    const mergedExtended = existing.extended || incoming.extended;
    const mergedExtensionsCount = Math.max(
        existing.extensionsCount,
        incoming.extensionsCount,
        mergedExtended ? 1 : 0
    );

    const isExistingFinal =
        existing.status === "completed" ||
        existing.status === "skipped" ||
        existing.status === "cancelled";

    // Preserve immutable terminal break outcomes so a completed break
    // is never overwritten to skipped/cancelled or downgraded to pending.
    const resolvedStatus = isExistingFinal
        ? existing.status
        : incoming.status;

    return {
        id: existing.id || incoming.id,
        breakNumber: existing.breakNumber || incoming.breakNumber || null,
        type: existing.type,
        status: resolvedStatus,
        extended: mergedExtended,
        extensionsCount: mergedExtensionsCount,
        feedbackId: incoming.feedbackId || existing.feedbackId || null,
        createdAt: existing.createdAt || incoming.createdAt,
        resolvedAt: existing.resolvedAt || incoming.resolvedAt,
        legacy: existing.legacy && incoming.legacy
    };
}

function deduplicateBreakRecords(records) {
    if (!Array.isArray(records)) return [];

    const byId = new Map();
    const byBreakNumber = new Map();
    const ordered = [];

    for (let i = 0; i < records.length; i += 1) {
        const normalized = normalizeBreakRecord(records[i]);
        if (!normalized) continue;

        let existingIndex = -1;
        if (normalized.id && byId.has(normalized.id)) {
            existingIndex = byId.get(normalized.id);
        } else if (
            normalized.breakNumber &&
            byBreakNumber.has(normalized.breakNumber)
        ) {
            existingIndex = byBreakNumber.get(normalized.breakNumber);
        }

        if (existingIndex >= 0) {
            const merged = mergeDuplicateBreakRecord(
                ordered[existingIndex],
                normalized
            );
            ordered[existingIndex] = merged;
            if (merged.id) {
                byId.set(merged.id, existingIndex);
            }
            if (merged.breakNumber) {
                byBreakNumber.set(merged.breakNumber, existingIndex);
            }
        } else {
            const newIndex = ordered.length;
            ordered.push(normalized);
            if (normalized.id) {
                byId.set(normalized.id, newIndex);
            }
            if (normalized.breakNumber) {
                byBreakNumber.set(normalized.breakNumber, newIndex);
            }
        }
    }

    return ordered;
}

function roundBreakPercentage(value) {
    if (!Number.isFinite(value) || value <= 0) return 0;
    const clamped = Math.min(Math.max(value, 0), 100);
    return Math.round(clamped * 10) / 10;
}

function formatBreakPercentage(value) {
    const rounded = roundBreakPercentage(value);
    return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function calculateBreakTrackerMetrics(records) {
    const uniqueRecords = deduplicateBreakRecords(records);

    let completedAutomaticBreaks = 0;
    let skippedAutomaticBreaks = 0;
    let pendingAutomaticBreaks = 0;
    let completedManualBreaks = 0;
    let incompleteManualBreaks = 0;

    for (let i = 0; i < uniqueRecords.length; i += 1) {
        const record = uniqueRecords[i];

        if (record.type === "automatic") {
            if (record.status === "completed") {
                // Extended automatic breaks count as exactly 1 completed break.
                completedAutomaticBreaks += 1;
            } else if (record.status === "skipped") {
                // Skipped automatic breaks count as incomplete eligible opportunities.
                skippedAutomaticBreaks += 1;
            } else if (
                record.status === "pending" ||
                record.status === "postponed"
            ) {
                // Postponed/pending breaks remain pending until completed or explicitly skipped.
                pendingAutomaticBreaks += 1;
            }
        } else if (record.type === "manual") {
            // Manual breaks never count as automatic break opportunities.
            if (record.status === "completed") {
                // Extended manual breaks count as exactly 1 completed break.
                completedManualBreaks += 1;
            } else {
                // Incomplete or cancelled manual breaks never count as completed manual breaks.
                incompleteManualBreaks += 1;
            }
        }
    }

    const totalEligibleAutomaticOpportunities =
        completedAutomaticBreaks + skippedAutomaticBreaks;
    const totalCompletedBreaks =
        completedAutomaticBreaks + completedManualBreaks;

    const automaticAdherenceExact =
        totalEligibleAutomaticOpportunities > 0
            ? (completedAutomaticBreaks / totalEligibleAutomaticOpportunities) * 100
            : 0;

    const manualShareExact =
        totalCompletedBreaks > 0
            ? (completedManualBreaks / totalCompletedBreaks) * 100
            : 0;

    const automaticCompletedShareExact =
        totalCompletedBreaks > 0
            ? (completedAutomaticBreaks / totalCompletedBreaks) * 100
            : 0;

    return {
        completedAutomaticBreaks,
        skippedAutomaticBreaks,
        pendingAutomaticBreaks,
        totalEligibleAutomaticOpportunities,
        automaticAdherenceExact,
        automaticAdherencePercentage: roundBreakPercentage(automaticAdherenceExact),
        completedManualBreaks,
        incompleteManualBreaks,
        totalCompletedBreaks,
        manualShareExact,
        manualSharePercentage: roundBreakPercentage(manualShareExact),
        automaticCompletedShareExact,
        deduplicatedRecordCount: uniqueRecords.length
    };
}

function buildLegacyBreakRecords({
    automaticBreaksCompleted = 0,
    skippedBreaks = 0,
    manualBreaksCompleted = 0
} = {}) {
    const records = [];
    const safeAutoCompleted = Math.max(0, Math.floor(Number(automaticBreaksCompleted) || 0));
    const safeAutoSkipped = Math.max(0, Math.floor(Number(skippedBreaks) || 0));
    const safeManualCompleted = Math.max(0, Math.floor(Number(manualBreaksCompleted) || 0));
    let seq = 0;

    for (let i = 1; i <= safeAutoCompleted; i += 1) {
        seq += 1;
        records.push({
            id: `legacy-auto-completed-${i}`,
            breakNumber: seq,
            type: "automatic",
            status: "completed",
            extended: false,
            extensionsCount: 0,
            feedbackId: null,
            createdAt: "",
            resolvedAt: null,
            legacy: true
        });
    }

    for (let i = 1; i <= safeAutoSkipped; i += 1) {
        seq += 1;
        records.push({
            id: `legacy-auto-skipped-${i}`,
            breakNumber: seq,
            type: "automatic",
            status: "skipped",
            extended: false,
            extensionsCount: 0,
            feedbackId: null,
            createdAt: "",
            resolvedAt: null,
            legacy: true
        });
    }

    for (let i = 1; i <= safeManualCompleted; i += 1) {
        seq += 1;
        records.push({
            id: `legacy-manual-completed-${i}`,
            breakNumber: seq,
            type: "manual",
            status: "completed",
            extended: false,
            extensionsCount: 0,
            feedbackId: null,
            createdAt: "",
            resolvedAt: null,
            legacy: true
        });
    }

    return records;
}

if (typeof window !== "undefined") {
    window.calculateBreakTrackerMetrics = calculateBreakTrackerMetrics;
    window.deduplicateBreakRecords = deduplicateBreakRecords;
    window.formatBreakPercentage = formatBreakPercentage;
    window.buildLegacyBreakRecords = buildLegacyBreakRecords;
}

/* =========================================================
   FOCUSGUARD — Smart Screen Break Companion
   Vanilla JavaScript
   ========================================================= */

if (typeof document !== "undefined") {
document.addEventListener("DOMContentLoaded", () => {
    /* =======================================================
       1. DOM ELEMENTS
       ======================================================= */

    const timerEl = document.getElementById("timer");
    const timerModeEl = document.getElementById("timer-mode");
    const timerStatusEl = document.getElementById("timer-status");
    const nextBreakTimeEl = document.getElementById("next-break-time");
    const progressRingEl = document.getElementById("progress-ring");

    const startBtn = document.getElementById("start-btn");
    const pauseBtn = document.getElementById("pause-btn");
    const resetBtn = document.getElementById("reset-btn");
    const takeBreakBtn = document.getElementById("take-break-btn");

    const sessionsCountEl = document.getElementById("sessions-count");
    const breaksCountEl = document.getElementById("breaks-count");
    const focusMinutesEl = document.getElementById("focus-minutes");
    const breakAdherenceEl = document.getElementById("break-adherence");

    const breakTypesTotalCountEl =
        document.getElementById("break-types-total-count");
    const automaticBreaksCountEl =
        document.getElementById("automatic-breaks-count");
    const manualBreaksCountEl =
        document.getElementById("manual-breaks-count");
    const automaticBreaksPctEl =
        document.getElementById("automatic-breaks-pct");
    const automaticBreaksRatioEl =
        document.getElementById("automatic-breaks-ratio");
    const manualBreaksPctEl =
        document.getElementById("manual-breaks-pct");
    const manualBreaksRatioEl =
        document.getElementById("manual-breaks-ratio");
    const breakTypesBarAutomaticEl =
        document.getElementById("break-types-bar-automatic");
    const breakTypesBarManualEl =
        document.getElementById("break-types-bar-manual");
    const breakTypesBarTrackEl =
        document.getElementById("break-types-bar-track");
    const breakTypesInsightEl =
        document.getElementById("break-types-insight");

    const focusHealthScoreEl = document.getElementById("focus-health-score");
    const focusHealthProgressEl = document.getElementById("focus-health-progress");

    const todayProgressPercentageEl =
        document.getElementById("today-progress-percentage");
    const todayProgressFillEl =
        document.getElementById("today-progress-fill");
    const progressSessionsEl =
        document.getElementById("progress-sessions");
    const progressBreaksEl =
        document.getElementById("progress-breaks");
    const progressFocusMinutesEl =
        document.getElementById("progress-focus-minutes");
    const progressBreakAdherenceEl =
        document.getElementById("progress-break-adherence");

    const breakModalEl = document.getElementById("break-modal");
    const breakModalEyebrowEl =
        document.getElementById("break-modal-eyebrow");
    const breakModalDescriptionEl =
        document.getElementById("break-modal-description");
    const breakTimerEl = document.getElementById("break-timer");
    const breakProgressBarEl = document.getElementById("break-progress-bar");
    const breakProgressFillEl = document.getElementById("break-progress-fill");
    const resetSpotlightEl = document.getElementById("reset-spotlight");
    const resetSpotlightIconEl = document.getElementById("reset-spotlight-icon");
    const resetSpotlightStepEl = document.getElementById("reset-spotlight-step");
    const resetSpotlightTitleEl = document.getElementById("reset-spotlight-title");
    const resetSpotlightInstructionEl =
        document.getElementById("reset-spotlight-instruction");
    const resetSpotlightTipEl =
        document.getElementById("reset-spotlight-tip");
    const resetSpotlightLinkEl = document.getElementById("reset-spotlight-link");
    const resetOfflineMessageEl =
        document.getElementById("reset-offline-message");
    const resetChooserEl = document.getElementById("reset-chooser");
    const resetChoiceCardEls = document.querySelectorAll(".reset-choice-card");
    const resetChoiceBtnEls = document.querySelectorAll("[data-reset-index]");
    const breakPostponeActionsEl =
        document.getElementById("break-postpone-actions");
    const postpone2Btn = document.getElementById("postpone-2-btn");
    const postpone5Btn = document.getElementById("postpone-5-btn");
    const skipBreakBtn = document.getElementById("skip-break-btn");

    const eyeTipEl = document.getElementById("eye-tip");
    const postureTipEl = document.getElementById("posture-tip");
    const wellnessTipEl = document.getElementById("wellness-tip");

    const breakCompleteModalEl =
        document.getElementById("break-complete-modal");
    const breakQualityForm = document.getElementById("break-quality");
    const feelingOptions = document.getElementById("feeling-options");
    const feelingButtons = document.querySelectorAll(".feeling-option");
    const submitFeelingBtn = document.getElementById("submit-feeling-btn");
    const skipFeedbackBtn = document.getElementById("skip-feedback-btn");
    const closeFeedbackBtn = document.getElementById("close-feedback-btn");
    const feedbackStatusMessageEl =
        document.getElementById("feedback-status-message");
    const resumeBtn = document.getElementById("resume-btn");

    const audioNotificationEl =
        document.getElementById("audio-notification");

    const themeToggleBtn =
        document.getElementById("theme-toggle-btn");
    const settingsBtn =
        document.getElementById("settings-btn");
    const settingsModalEl =
        document.getElementById("settings-modal");
    const closeSettingsBtn =
        document.getElementById("close-settings-btn");
    const settingsSoundToggleBtn =
        document.getElementById("settings-sound-toggle");
    const settingsSoundStateEl =
        document.getElementById("settings-sound-state");
    const settingsThemeButtons =
        document.querySelectorAll("[data-theme-choice]");
    const settingsDurationsForm =
        document.getElementById("settings-durations-form");
    const settingsFocusDurationEl =
        document.getElementById("settings-focus-duration");
    const settingsBreakDurationEl =
        document.getElementById("settings-break-duration");
    const settingsSaveBtn =
        document.getElementById("settings-save-btn");
    const settingsSaveStatusEl =
        document.getElementById("settings-save-status");
    const settingsDurationNoteEl =
        document.getElementById("settings-duration-note");
    const testingNoteBtn =
        document.getElementById("testing-note-btn");
    const testingNoteModalEl =
        document.getElementById("testing-note-modal");
    const closeTestingNoteBtn =
        document.getElementById("close-testing-note-btn");


    /* =======================================================
       2. TIMER CONFIGURATION
       ======================================================= */

    // Default durations derived from centralized TIMER_CONFIG:
    // TEST_MODE = true  → 2 minutes (120 seconds) focus / 20 seconds break
    // TEST_MODE = false → 20 minutes (1200 seconds) focus / 20 seconds break
    const DEFAULT_FOCUS_DURATION = ACTIVE_TIMER_CONFIG.focusSeconds;
    const DEFAULT_BREAK_DURATION = ACTIVE_TIMER_CONFIG.breakSeconds;
    const ALLOWED_FOCUS_DURATIONS = new Set([
        300, 600, 900, 1200, 1500, 1800, 2700, 3600
    ]);
    const ALLOWED_BREAK_DURATIONS = new Set([
        10, 20, 30, 60, 120, 300, 600, 900
    ]);
    const NOTIFICATION_AUDIO_PATH = "assets/notification.wav";

    const STORAGE_KEY = "focusguardData";
    const THEME_KEY = "focusguardTheme";
    const SOUND_KEY = "focusguardSoundEnabled";
    const RESET_ROTATION_KEY = "focusguardResetRotationIndex";
    const TIMER_SETTINGS_KEY = "focusguardTimerSettings";
    const POSTPONE_STATE_KEY = "focusguardPendingPostpone";

    // Single source of truth for saved durations (applied to new sessions)
    // and active session totals (protecting any currently running session).
    let configuredFocusDuration = DEFAULT_FOCUS_DURATION;
    let configuredBreakDuration = DEFAULT_BREAK_DURATION;
    let activeFocusDuration = configuredFocusDuration;
    let activeBreakDuration = configuredBreakDuration;

    let soundEnabled = true;

    let mode = "focus";
    let timeRemaining = activeFocusDuration;
    let isRunning = false;
    let timerInterval = null;
    let breakStarted = false;
    let currentBreakType = "Automatic";
    let activeBreakRecordId = null;
    let breakRecordCounter = 0;
    let currentSessionFocusSeconds = 0;
    let lastAutomaticCompletedFocusSeconds = DEFAULT_FOCUS_DURATION;

    // Pending postponed break state (deadline-based so background tabs and refreshes stay accurate)
    let pendingPostpone = null;
    let postponeCheckInterval = null;
    let settingsAutoCloseTimeout = null;

    let selectedFeeling = null;
    let feedbackSubmitted = false;
    let feedbackAutoCloseTimeout = null;
    let lastCompletedBreak = {
        breakId: null,
        breakNumber: 0,
        breakType: "Automatic"
    };

    const FEELING_LABELS = {
        tired: "Tired",
        neutral: "Okay",
        good: "Good",
        great: "Great"
    };

    let stats = {
        sessionsCompleted: 0,
        breaksCompleted: 0,
        automaticBreaksCompleted: 0,
        manualBreaksCompleted: 0,
        totalFocusSeconds: 0,
        skippedBreaks: 0,
        lastBreakNumber: 0,
        breakRecords: [],
        feelingHistory: []
    };

    const eyeTips = [
        "Look away from the screen and focus on something distant.",
        "Blink slowly several times and let your eyes relax.",
        "Close your eyes for a few seconds and take a gentle visual reset.",
        "Shift your focus away from the screen and relax your gaze.",
        "Give your eyes a moment away from bright screen content."
    ];

    const postureTips = [
        "Gently tilt your head to the right and hold for 5 seconds.",
        "Gently tilt your head to the left and hold for 5 seconds.",
        "Slowly turn your head to the right, then return to center.",
        "Slowly turn your head to the left, then return to center.",
        "Gently bring your chin toward your chest, then return to neutral.",
        "Slowly roll your shoulders backward 5 times and relax."
    ];

    const wellnessTips = [
        "Remember to relax your shoulders and avoid leaning toward the screen.",
        "A short screen break can be a useful moment to reset your attention.",
        "Use your break to change posture and give your eyes a moment away from the screen.",
        "Small, consistent breaks can help make long study sessions more structured.",
        "Before starting again, take a breath and settle into a comfortable posture."
    ];

    const RESET_ACTIVITIES = [
        {
            id: "eye-rest",
            icon: "👁️",
            title: "Rest Your Eyes",
            instruction:
                "Look away from your screen and focus on a distant object. Blink naturally.",
            tip: "Give your eyes a moment away from nearby screens.",
            searchQuery: "how to rest your eyes during screen breaks",
            learnMoreAriaLabel:
                "Learn more about Rest Your Eyes (opens in a new tab)"
        },
        {
            id: "neck-reset",
            icon: "↔️",
            title: "Move Your Neck",
            instruction:
                "Gently move your neck from side to side without forcing or overstretching.",
            tip: "Keep movements slow and comfortable.",
            searchQuery: "gentle neck movements and desk posture",
            learnMoreAriaLabel:
                "Learn more about Move Your Neck (opens in a new tab)"
        },
        {
            id: "shoulder-reset",
            icon: "🧘",
            title: "Relax Your Shoulders",
            instruction:
                "Gently roll your shoulders and release unnecessary tension.",
            tip: "Keep your shoulders relaxed rather than raised.",
            searchQuery:
                "gentle shoulder rolls and shoulder relaxation exercises",
            learnMoreAriaLabel:
                "Learn more about Relax Your Shoulders (opens in a new tab)"
        },
        {
            id: "breathing-reset",
            icon: "😌",
            title: "Breathe & Reset",
            instruction:
                "Take a slow, comfortable breath and relax.",
            tip: "Breathe naturally without forcing or holding your breath.",
            searchQuery: "short breathing and relaxation exercises",
            learnMoreAriaLabel:
                "Learn more about Breathe & Reset (opens in a new tab)"
        }
    ];

    let nextSuggestedResetIndex = 0;
    let currentSuggestedResetIndex = 0;
    let activeResetActivityIndex = 0;
    let isNetworkOnline =
        typeof navigator !== "undefined" &&
        typeof navigator.onLine === "boolean"
            ? navigator.onLine
            : true;

    function isBrowserOnline() {
        if (
            typeof navigator !== "undefined" &&
            typeof navigator.onLine === "boolean"
        ) {
            return navigator.onLine;
        }
        return isNetworkOnline;
    }

    function setResetOfflineMessageVisible(visible) {
        if (!resetOfflineMessageEl) return;

        if (visible) {
            resetOfflineMessageEl.textContent =
                "Internet connection required to search.";
            resetOfflineMessageEl.classList.remove("hidden");
        } else {
            resetOfflineMessageEl.classList.add("hidden");
        }
    }

    function buildGoogleSearchUrl(query) {
        return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    }

    function loadResetRotationIndex() {
        try {
            const raw = localStorage.getItem(RESET_ROTATION_KEY);
            const parsed = Number.parseInt(raw, 10);
            if (
                Number.isInteger(parsed) &&
                parsed >= 0 &&
                RESET_ACTIVITIES.length > 0
            ) {
                nextSuggestedResetIndex = parsed % RESET_ACTIVITIES.length;
                return;
            }
        } catch (error) {
            // Fall back cleanly to index 0 if storage is unavailable.
        }
        nextSuggestedResetIndex = 0;
    }

    function saveResetRotationIndex(index) {
        try {
            if (RESET_ACTIVITIES.length > 0) {
                const normalized =
                    ((Number(index) || 0) % RESET_ACTIVITIES.length +
                        RESET_ACTIVITIES.length) %
                    RESET_ACTIVITIES.length;
                localStorage.setItem(RESET_ROTATION_KEY, String(normalized));
            }
        } catch (error) {
            // Rotation still works cleanly for the current session.
        }
    }


    /* =======================================================
       3. UTILITY FUNCTIONS
       ======================================================= */

    function formatTime(totalSeconds) {
        const safeSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
        const minutes = Math.floor(safeSeconds / 60);
        const seconds = safeSeconds % 60;

        return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    function formatDurationText(totalSeconds) {
        if (totalSeconds < 60) {
            return `${totalSeconds}-second`;
        }
        const minutes = Math.round(totalSeconds / 60);
        return `${minutes}-minute`;
    }

    function formatDurationPhrase(totalSeconds) {
        if (totalSeconds < 60) {
            return `${totalSeconds} seconds`;
        }
        const minutes = Math.round(totalSeconds / 60);
        return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
    }

    function formatIsoDuration(totalSeconds) {
        if (totalSeconds < 60) {
            return `PT${totalSeconds}S`;
        }
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return seconds > 0 ? `PT${minutes}M${seconds}S` : `PT${minutes}M`;
    }

    function secondsToDisplayMinutes(totalSeconds) {
        const safeSeconds = Math.max(0, Number(totalSeconds) || 0);
        if (safeSeconds === 0) return 0;
        return Number((safeSeconds / 60).toFixed(2));
    }

    function clamp(value, min, max) {
        return Math.min(Math.max(value, min), max);
    }

    function safeNumber(value, fallback = 0) {
        const number = Number(value);
        return Number.isFinite(number) ? number : fallback;
    }

    function isLegacyTestRecord(entry) {
        return Boolean(
            entry &&
            (entry.isTestData === true || entry.dataTag === "TEST DATA")
        );
    }

    function setModalVisibility(modal, visible) {
        if (!modal) return;

        modal.classList.toggle("hidden", !visible);
        modal.setAttribute("aria-hidden", String(!visible));

        if (visible) {
            document.body.classList.add("modal-open");
        } else if (
            (!breakModalEl || breakModalEl.classList.contains("hidden")) &&
            (!breakCompleteModalEl ||
                breakCompleteModalEl.classList.contains("hidden")) &&
            (!testingNoteModalEl ||
                testingNoteModalEl.classList.contains("hidden")) &&
            (!settingsModalEl ||
                settingsModalEl.classList.contains("hidden"))
        ) {
            document.body.classList.remove("modal-open");
        }
    }

    function openTestingNoteModal() {
        if (!testingNoteModalEl) return;

        setModalVisibility(testingNoteModalEl, true);
        testingNoteBtn?.setAttribute("aria-expanded", "true");
        closeTestingNoteBtn?.focus?.();
    }

    function closeTestingNoteModal() {
        if (!testingNoteModalEl) return;

        setModalVisibility(testingNoteModalEl, false);
        testingNoteBtn?.setAttribute("aria-expanded", "false");
        testingNoteBtn?.focus?.();
    }

    function syncProgressHistory(hourlyDeltas) {
        const breakMetrics = calculateBreakTrackerMetrics(stats.breakRecords);

        if (
            hourlyDeltas &&
            typeof window.recordHourlyActivity === "function"
        ) {
            window.recordHourlyActivity(hourlyDeltas);
        }

        if (typeof window.updateTodayHistory === "function") {
            window.updateTodayHistory({
                sessionsCompleted: stats.sessionsCompleted,
                breaksCompleted: stats.breaksCompleted,
                automaticBreaksCompleted: stats.automaticBreaksCompleted,
                manualBreaksCompleted: stats.manualBreaksCompleted,
                eligibleAutomaticOpportunities:
                    breakMetrics.totalEligibleAutomaticOpportunities,
                automaticAdherence: breakMetrics.automaticAdherenceExact,
                totalFocusSeconds: stats.totalFocusSeconds,
                focusHealth: calculateFocusHealth()
            });
        }

        if (typeof window.updateProgressHistoryUI === "function") {
            window.updateProgressHistoryUI();
        }
    }

    function enforceMaxFeedbackHistoryEntries() {
        const maxEntries = 21;
        if (typeof window.enforceFeedbackHistoryLimit === "function") {
            const result = window.enforceFeedbackHistoryLimit(
                maxEntries,
                stats.feelingHistory
            );
            if (result && typeof result.isEntryKept === "function") {
                const pruned = stats.feelingHistory.filter((entry) =>
                    result.isEntryKept(entry)
                );
                if (pruned.length !== stats.feelingHistory.length) {
                    stats.feelingHistory = pruned;
                    saveData();
                }
            }
            return;
        }

        if (stats.feelingHistory.length > maxEntries) {
            stats.feelingHistory = stats.feelingHistory
                .slice()
                .sort((a, b) => {
                    const tA = a?.timestamp ? new Date(a.timestamp).getTime() : 0;
                    const tB = b?.timestamp ? new Date(b.timestamp).getTime() : 0;
                    return tB - tA;
                })
                .slice(0, maxEntries)
                .reverse();
            saveData();
        }
    }

    function syncFeedbackHistoryUI() {
        if (typeof window.updateFeedbackHistoryUI === "function") {
            window.updateFeedbackHistoryUI(stats.feelingHistory);
        }
    }


    /* =======================================================
       4. TIMER DISPLAY
       ======================================================= */

    function updateProgressRing() {
        if (!progressRingEl) return;

        const total = Math.max(
            1,
            mode === "focus" ? activeFocusDuration : activeBreakDuration
        );

        const elapsed = total - timeRemaining;
        const progress = clamp((elapsed / total) * 100, 0, 100);

        // CSS uses --ring-progress for the visual conic-gradient.
        progressRingEl.style.setProperty(
            "--ring-progress",
            `${progress}%`
        );

        progressRingEl.setAttribute(
            "aria-valuenow",
            String(Math.round(progress))
        );
    }

    function getRemainingPostponeSeconds() {
        if (!pendingPostpone || !Number.isFinite(pendingPostpone.deadline)) {
            return 0;
        }
        return Math.max(
            0,
            Math.ceil((pendingPostpone.deadline - Date.now()) / 1000)
        );
    }

    function updateTimerDisplay() {
        const formatted = formatTime(timeRemaining);

        if (mode === "focus") {
            if (timerEl) {
                timerEl.textContent = formatted;
                timerEl.setAttribute(
                    "datetime",
                    formatIsoDuration(activeFocusDuration)
                );
            }
            if (nextBreakTimeEl) {
                nextBreakTimeEl.textContent = pendingPostpone
                    ? formatTime(getRemainingPostponeSeconds())
                    : formatted;
            }
            if (timerModeEl) timerModeEl.textContent = "FOCUS SESSION";

            if (breakTimerEl && breakModalEl?.classList.contains("hidden")) {
                breakTimerEl.textContent = formatTime(configuredBreakDuration);
            }
        }

        updateProgressRing();
    }


    /* =======================================================
       5. TIMER CONTROLS
       ======================================================= */

    function clearTimerInterval() {
        if (timerInterval !== null) {
            clearInterval(timerInterval);
            timerInterval = null;
        }
    }

    function setDefaultTimerStatus() {
        if (!timerStatusEl) return;

        const primaryLine = document.createElement("span");
        primaryLine.className = "status-text-primary";
        primaryLine.textContent = "Deep focus starts here.";

        const secondaryLine = document.createElement("span");
        secondaryLine.className = "status-text-secondary";
        secondaryLine.textContent = "Your well-being matters too.";

        timerStatusEl.textContent = "";
        timerStatusEl.appendChild(primaryLine);
        timerStatusEl.appendChild(secondaryLine);
    }

    function startTimer() {
        if (isRunning || mode !== "focus") return;

        isRunning = true;
        setDefaultTimerStatus();

        updateButtonStates();

        timerInterval = setInterval(() => {
            if (timeRemaining > 0) {
                timeRemaining -= 1;
                currentSessionFocusSeconds += 1;
                updateTimerDisplay();
            }

            if (timeRemaining <= 0) {
                completeFocusSession();
            }
        }, 1000);
    }

    function pauseTimer() {
        if (!isRunning) return;

        clearTimerInterval();
        isRunning = false;

        if (timerStatusEl) {
            timerStatusEl.textContent = "Timer paused.";
        }

        updateButtonStates();
    }

    function generateBreakRecordId(type) {
        breakRecordCounter += 1;
        const normalizedType = normalizeBreakType(type) || "automatic";
        return `BRK-${normalizedType}-${Date.now()}-${breakRecordCounter}`;
    }

    function getHighestStoredBreakNumber() {
        let highest = Math.max(
            0,
            Math.floor(safeNumber(stats.lastBreakNumber, 0))
        );

        stats.breakRecords.forEach((record) => {
            const num = normalizePositiveInteger(record?.breakNumber);
            if (num && num > highest) {
                highest = num;
            }
        });

        stats.feelingHistory.forEach((entry) => {
            const num = normalizePositiveInteger(entry?.breakNumber);
            if (num && num > highest) {
                highest = num;
            }
        });

        // Also inspect all persisted days in focusGuardHistory so the lifetime counter
        // never resets across days or reuses an older historical break number.
        try {
            const rawHistory = localStorage.getItem("focusGuardHistory");
            if (rawHistory) {
                const parsedHistory = JSON.parse(rawHistory);
                if (parsedHistory && typeof parsedHistory === "object") {
                    Object.values(parsedHistory).forEach((dayData) => {
                        if (
                            dayData &&
                            !isLegacyTestRecord(dayData) &&
                            Array.isArray(dayData.feelingHistory)
                        ) {
                            dayData.feelingHistory.forEach((entry) => {
                                if (!entry || isLegacyTestRecord(entry)) return;
                                const num = normalizePositiveInteger(
                                    entry.breakNumber
                                );
                                if (num && num > highest) {
                                    highest = num;
                                }
                            });
                        }
                    });
                }
            }
        } catch (error) {
            // Ignore storage read restrictions.
        }

        return highest;
    }

    function allocateNextBreakNumber() {
        const nextNumber = getHighestStoredBreakNumber() + 1;
        stats.lastBreakNumber = nextNumber;
        return nextNumber;
    }

    function ensureBreakRecordsHaveUniqueNumbers() {
        const usedNumbers = new Set();
        let highest = getHighestStoredBreakNumber();

        stats.breakRecords.forEach((record) => {
            const num = normalizePositiveInteger(record?.breakNumber);
            if (num) {
                usedNumbers.add(num);
                if (num > highest) {
                    highest = num;
                }
            }
        });

        stats.breakRecords.forEach((record) => {
            if (!record) return;
            const currentNum = normalizePositiveInteger(record.breakNumber);
            if (!currentNum) {
                highest += 1;
                while (usedNumbers.has(highest)) {
                    highest += 1;
                }
                record.breakNumber = highest;
                usedNumbers.add(highest);
            }
        });

        stats.lastBreakNumber = Math.max(
            Math.floor(safeNumber(stats.lastBreakNumber, 0)),
            highest
        );
    }

    function syncBreakStatsFromRecords() {
        stats.breakRecords = deduplicateBreakRecords(stats.breakRecords);
        ensureBreakRecordsHaveUniqueNumbers();
        const metrics = calculateBreakTrackerMetrics(stats.breakRecords);

        stats.automaticBreaksCompleted = metrics.completedAutomaticBreaks;
        stats.manualBreaksCompleted = metrics.completedManualBreaks;
        stats.breaksCompleted = metrics.totalCompletedBreaks;
        stats.skippedBreaks = metrics.skippedAutomaticBreaks;

        return metrics;
    }

    function upsertBreakRecord(rawRecord, { persist = true, refreshUI = true } = {}) {
        const normalized = normalizeBreakRecord(rawRecord);
        if (!normalized) return null;

        if (!normalized.id) {
            normalized.id = generateBreakRecordId(normalized.type);
        }

        const existingIndex = stats.breakRecords.findIndex(
            (entry) =>
                entry &&
                (entry.id === normalized.id ||
                    (normalized.breakNumber &&
                        entry.breakNumber === normalized.breakNumber))
        );

        let storedRecord;
        if (existingIndex >= 0) {
            storedRecord = mergeDuplicateBreakRecord(
                stats.breakRecords[existingIndex],
                normalized
            );
            stats.breakRecords[existingIndex] = storedRecord;
        } else {
            if (!normalized.breakNumber) {
                normalized.breakNumber = allocateNextBreakNumber();
            } else if (normalized.breakNumber > stats.lastBreakNumber) {
                stats.lastBreakNumber = normalized.breakNumber;
            }
            storedRecord = normalized;
            stats.breakRecords.push(storedRecord);
        }

        syncBreakStatsFromRecords();

        if (persist) {
            saveData();
        }

        if (refreshUI) {
            updateStatistics();
        }

        return storedRecord;
    }

    function beginBreakRecord(type) {
        const normalizedType = normalizeBreakType(type) || "automatic";
        const breakNumber = allocateNextBreakNumber();
        const record = upsertBreakRecord(
            {
                id: generateBreakRecordId(normalizedType),
                breakNumber,
                type: normalizedType,
                status: "pending",
                extended: false,
                extensionsCount: 0,
                feedbackId: null,
                createdAt: new Date().toISOString(),
                resolvedAt: null
            },
            { persist: true, refreshUI: true }
        );

        activeBreakRecordId = record ? record.id : null;
        return record;
    }

    function isTerminalBreakStatus(status) {
        return (
            status === "completed" ||
            status === "skipped" ||
            status === "cancelled"
        );
    }

    function resolveBreakRecordById(recordId, targetStatus, extraFields = {}) {
        if (!recordId) return null;

        const existing = stats.breakRecords.find(
            (entry) => entry && entry.id === recordId
        );
        if (!existing) return null;

        const normalizedStatus = normalizeBreakStatus(targetStatus);
        if (!normalizedStatus) return null;

        // Never transition an already-resolved break record a second time.
        if (isTerminalBreakStatus(existing.status)) {
            if (activeBreakRecordId === recordId) {
                activeBreakRecordId = null;
            }
            return existing;
        }

        const isTerminal =
            normalizedStatus === "completed" ||
            normalizedStatus === "extended" ||
            normalizedStatus === "skipped" ||
            normalizedStatus === "cancelled";

        const updated = upsertBreakRecord(
            {
                ...existing,
                ...extraFields,
                id: existing.id,
                breakNumber: existing.breakNumber,
                type: existing.type,
                status: normalizedStatus,
                resolvedAt: isTerminal
                    ? extraFields.resolvedAt || new Date().toISOString()
                    : existing.resolvedAt
            },
            { persist: true, refreshUI: true }
        );

        if (isTerminal && activeBreakRecordId === recordId) {
            activeBreakRecordId = null;
        }

        return updated;
    }

    function postponeBreakRecord(recordId = activeBreakRecordId) {
        return resolveBreakRecordById(recordId, "postponed");
    }

    function extendBreakRecord(recordId = activeBreakRecordId) {
        if (!recordId) return null;
        const existing = stats.breakRecords.find(
            (entry) => entry && entry.id === recordId
        );
        if (!existing) return null;

        return upsertBreakRecord(
            {
                ...existing,
                extended: true,
                extensionsCount: Math.max(1, (existing.extensionsCount || 0) + 1)
            },
            { persist: true, refreshUI: true }
        );
    }

    function resetTimer() {
        clearTimerInterval();
        stopNotificationSound();

        if (mode === "break" && activeBreakRecordId) {
            const abortStatus =
                currentBreakType === "Manual" ? "cancelled" : "skipped";
            resolveBreakRecordById(activeBreakRecordId, abortStatus);
        }

        isRunning = false;
        mode = "focus";
        activeFocusDuration = configuredFocusDuration;
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeFocusDuration;
        breakStarted = false;
        currentBreakType = "Automatic";
        activeBreakRecordId = null;
        currentSessionFocusSeconds = 0;
        selectedFeeling = null;

        hideBreakModal();
        hideBreakCompleteModal();
        clearFeelingSelection();

        setDefaultTimerStatus();

        if (timerModeEl) {
            timerModeEl.textContent = "FOCUS SESSION";
        }

        updateTimerDisplay();
        updateStatistics();
        updateButtonStates();
        syncProgressHistory();
    }


    /* =======================================================
       6. FOCUS → BREAK (AUTOMATIC & MANUAL)
       ======================================================= */

    function clearPostponeWatcher() {
        if (postponeCheckInterval !== null) {
            clearInterval(postponeCheckInterval);
            postponeCheckInterval = null;
        }
    }

    function persistPendingPostponement() {
        try {
            if (pendingPostpone && pendingPostpone.pending) {
                localStorage.setItem(
                    POSTPONE_STATE_KEY,
                    JSON.stringify(pendingPostpone)
                );
            } else {
                localStorage.removeItem(POSTPONE_STATE_KEY);
            }
        } catch (error) {
            // Postponement still works cleanly for the active session.
        }
    }

    function cancelPendingPostponement() {
        clearPostponeWatcher();
        pendingPostpone = null;
        persistPendingPostponement();
    }

    function updatePostponedStatusBanner() {
        if (!pendingPostpone) return;
        const remainingSeconds = getRemainingPostponeSeconds();

        if (nextBreakTimeEl && mode === "focus") {
            nextBreakTimeEl.textContent = formatTime(remainingSeconds);
        }
    }

    function triggerPendingPostponedBreak() {
        if (!pendingPostpone) return;

        const savedPostpone = { ...pendingPostpone };
        cancelPendingPostponement();

        // Guard: never trigger if already inside a break or if the original record was already resolved.
        if (mode === "break") return;

        const existingRecord = stats.breakRecords.find(
            (entry) => entry && entry.id === savedPostpone.breakRecordId
        );

        if (existingRecord && isTerminalBreakStatus(existingRecord.status)) {
            updateTimerDisplay();
            return;
        }

        clearTimerInterval();
        stopNotificationSound();
        isRunning = false;
        currentSessionFocusSeconds = 0;

        mode = "break";
        currentBreakType = "Automatic";
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeBreakDuration;
        breakStarted = false;

        // Resume the existing pending break record without creating a duplicate.
        if (existingRecord) {
            activeBreakRecordId = existingRecord.id;
            resolveBreakRecordById(existingRecord.id, "pending");
        } else {
            beginBreakRecord("automatic");
        }

        const completedSeconds =
            Number.isFinite(savedPostpone.completedFocusSeconds) &&
            savedPostpone.completedFocusSeconds > 0
                ? savedPostpone.completedFocusSeconds
                : activeFocusDuration;
        lastAutomaticCompletedFocusSeconds = completedSeconds;

        updateStatistics();
        updateTips();
        updateBreakTimerDisplay();

        if (timerStatusEl) {
            timerStatusEl.textContent =
                `Time for your postponed ${formatDurationText(activeBreakDuration)} break!`;
        }

        playNotification();
        showBreakModal("Automatic", completedSeconds);
        saveData();
        syncProgressHistory();

        startBreak();
    }

    function checkPendingPostponementDeadline() {
        if (!pendingPostpone) {
            clearPostponeWatcher();
            return;
        }

        if (Date.now() >= pendingPostpone.deadline) {
            triggerPendingPostponedBreak();
            return;
        }

        updatePostponedStatusBanner();
    }

    function startPostponeWatcher() {
        clearPostponeWatcher();
        if (!pendingPostpone) return;

        checkPendingPostponementDeadline();
        if (!pendingPostpone) return;

        postponeCheckInterval = setInterval(() => {
            checkPendingPostponementDeadline();
        }, 1000);
    }

    function postponeCurrentBreak(minutes) {
        if (mode !== "break" || currentBreakType !== "Automatic") return;

        const safeMinutes = Number(minutes);
        if (safeMinutes !== 2 && safeMinutes !== 5) return;

        // Prevent conflicting timers and stop active break countdown/audio.
        clearTimerInterval();
        clearPostponeWatcher();
        stopNotificationSound();
        isRunning = false;
        breakStarted = false;

        // Update the existing automatic break record as postponed without creating duplicates.
        let recordId = activeBreakRecordId;
        if (recordId) {
            const updatedRecord = postponeBreakRecord(recordId);
            recordId = updatedRecord ? updatedRecord.id : recordId;
        } else {
            const fallbackRecord = beginBreakRecord("automatic");
            if (fallbackRecord) {
                postponeBreakRecord(fallbackRecord.id);
                recordId = fallbackRecord.id;
            }
        }

        const deadline = Date.now() + safeMinutes * 60 * 1000;
        pendingPostpone = {
            pending: true,
            breakRecordId: recordId,
            deadline,
            durationMinutes: safeMinutes,
            completedFocusSeconds: lastAutomaticCompletedFocusSeconds
        };
        persistPendingPostponement();

        hideBreakModal();

        // Return to focus mode so the user can continue working until the postponed break starts.
        mode = "focus";
        currentBreakType = "Automatic";
        activeBreakRecordId = null;
        activeFocusDuration = configuredFocusDuration;
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeFocusDuration;
        currentSessionFocusSeconds = 0;

        if (timerModeEl) {
            timerModeEl.textContent = "FOCUS SESSION";
        }

        if (timerStatusEl) {
            timerStatusEl.textContent =
                `Break postponed for ${safeMinutes} minutes. Your break will start automatically when time is up.`;
        }

        updateTimerDisplay();
        updateStatistics();
        updateButtonStates();
        saveData();
        syncProgressHistory();

        startPostponeWatcher();
    }

    function restorePendingPostponement() {
        let parsed = null;
        try {
            const raw = localStorage.getItem(POSTPONE_STATE_KEY);
            if (raw) {
                parsed = JSON.parse(raw);
            }
        } catch (error) {
            cancelPendingPostponement();
            return;
        }

        if (
            !parsed ||
            parsed.pending !== true ||
            !parsed.breakRecordId ||
            !Number.isFinite(Number(parsed.deadline))
        ) {
            if (parsed !== null) {
                cancelPendingPostponement();
            }
            return;
        }

        const existingRecord = stats.breakRecords.find(
            (entry) => entry && entry.id === parsed.breakRecordId
        );

        // Clear stale postponement if the break record no longer exists or is already resolved.
        if (!existingRecord || isTerminalBreakStatus(existingRecord.status)) {
            cancelPendingPostponement();
            return;
        }

        const safeDurationMinutes =
            Number(parsed.durationMinutes) === 5 ? 5 : 2;
        const safeCompletedFocusSeconds =
            Number.isFinite(Number(parsed.completedFocusSeconds)) &&
            Number(parsed.completedFocusSeconds) > 0
                ? Number(parsed.completedFocusSeconds)
                : configuredFocusDuration;

        pendingPostpone = {
            pending: true,
            breakRecordId: existingRecord.id,
            deadline: Number(parsed.deadline),
            durationMinutes: safeDurationMinutes,
            completedFocusSeconds: safeCompletedFocusSeconds
        };

        if (Date.now() >= pendingPostpone.deadline) {
            triggerPendingPostponedBreak();
            return;
        }

        if (timerStatusEl) {
            timerStatusEl.textContent =
                `Break postponed for ${safeDurationMinutes} minutes. Your break will start automatically when time is up.`;
        }

        updateTimerDisplay();
        startPostponeWatcher();
    }

    function completeFocusSession() {
        clearTimerInterval();
        // Cancel any lingering postponement timer so two automatic breaks can never conflict.
        cancelPendingPostponement();
        isRunning = false;

        // Record a focus session only when its full focus timer reaches zero,
        // using its actual completed elapsed duration in seconds.
        const completedFocusSeconds =
            currentSessionFocusSeconds > 0
                ? currentSessionFocusSeconds
                : activeFocusDuration;
        lastAutomaticCompletedFocusSeconds = completedFocusSeconds;
        const completedAt = new Date();

        stats.sessionsCompleted += 1;
        stats.totalFocusSeconds += completedFocusSeconds;
        currentSessionFocusSeconds = 0;

        mode = "break";
        currentBreakType = "Automatic";
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeBreakDuration;
        breakStarted = false;

        // Track this automatic break opportunity as pending until completed or skipped.
        beginBreakRecord("automatic");

        updateStatistics();
        updateTips();
        updateBreakTimerDisplay();

        if (timerStatusEl) {
            timerStatusEl.textContent =
                `Time for a ${formatDurationText(activeBreakDuration)} break!`;
        }

        playNotification();

        showBreakModal("Automatic", completedFocusSeconds);
        saveData();
        syncProgressHistory({
            sessionsDelta: 1,
            focusSecondsDelta: completedFocusSeconds,
            timestamp: completedAt.toISOString()
        });

        // Automatically start the break countdown.
        startBreak();
    }

    function takeBreakNow() {
        if (mode === "break") return;

        // If a postponed automatic break is pending, cancel its timer to prevent a duplicate automatic break.
        if (pendingPostpone) {
            cancelPendingPostponement();
        }

        // Immediately stop focus countdown and any playing notification audio.
        clearTimerInterval();
        stopNotificationSound();
        isRunning = false;

        // Incomplete focus sessions are never counted as completed sessions or focus minutes,
        // and manual breaks never count as focus minutes.
        currentSessionFocusSeconds = 0;

        mode = "break";
        currentBreakType = "Manual";
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeBreakDuration;
        breakStarted = false;

        // Track this manual break as pending until completed (incomplete/cancelled manual breaks never count).
        beginBreakRecord("manual");

        updateStatistics();
        updateTips();
        updateBreakTimerDisplay();
        saveData();
        syncProgressHistory();

        showBreakModal("Manual");

        // Start the break countdown immediately.
        startBreak();
    }


    /* =======================================================
       7. BREAK SYSTEM
       ======================================================= */

    function updateBreakProgressBar(remainingSeconds = activeBreakDuration) {
        const totalBreakSeconds = Math.max(1, activeBreakDuration);
        const clampedRemaining = Math.max(
            0,
            Math.min(totalBreakSeconds, Number(remainingSeconds) || 0)
        );
        const elapsedSeconds = totalBreakSeconds - clampedRemaining;
        const progressPercent = Math.min(
            100,
            Math.max(0, (elapsedSeconds / totalBreakSeconds) * 100)
        );

        if (breakProgressFillEl) {
            breakProgressFillEl.style.width = `${progressPercent}%`;
        }

        if (breakProgressBarEl) {
            breakProgressBarEl.setAttribute(
                "aria-valuenow",
                String(Math.round(progressPercent))
            );
        }
    }

    function renderActiveResetActivity(activityIndex, userSelected = false) {
        const totalActivities = RESET_ACTIVITIES.length;
        if (totalActivities === 0) return;

        const safeIndex =
            ((Number(activityIndex) || 0) % totalActivities + totalActivities) %
            totalActivities;
        activeResetActivityIndex = safeIndex;

        const activity = RESET_ACTIVITIES[safeIndex];
        if (!activity) return;

        const isSuggestedChoice = safeIndex === currentSuggestedResetIndex;

        if (resetSpotlightEl) {
            resetSpotlightEl.setAttribute("data-activity", activity.id);
        }

        if (resetSpotlightIconEl) {
            resetSpotlightIconEl.textContent = activity.icon;
        }

        if (resetSpotlightStepEl) {
            const breakLabel = formatDurationPhrase(
                activeBreakDuration
            ).toUpperCase();
            resetSpotlightStepEl.textContent =
                userSelected && !isSuggestedChoice
                    ? `SELECTED RESET · ${breakLabel}`
                    : `SUGGESTED RESET · ${breakLabel}`;
        }

        if (resetSpotlightTitleEl) {
            resetSpotlightTitleEl.textContent = activity.title;
        }

        if (resetSpotlightInstructionEl) {
            resetSpotlightInstructionEl.textContent = activity.instruction;
        }

        if (resetSpotlightTipEl) {
            resetSpotlightTipEl.textContent = `Tip: ${activity.tip}`;
        }

        if (resetSpotlightLinkEl) {
            resetSpotlightLinkEl.setAttribute(
                "href",
                buildGoogleSearchUrl(activity.searchQuery)
            );
            resetSpotlightLinkEl.setAttribute(
                "aria-label",
                activity.learnMoreAriaLabel
            );
        }

        resetChoiceCardEls.forEach((cardEl, index) => {
            cardEl.classList.toggle("is-selected", index === safeIndex);
            cardEl.classList.toggle(
                "is-suggested",
                index === currentSuggestedResetIndex
            );
        });

        resetChoiceBtnEls.forEach((btnEl, index) => {
            btnEl.setAttribute("aria-checked", String(index === safeIndex));
        });
    }

    function showBreakModal(
        breakType = currentBreakType,
        completedFocusSeconds = activeFocusDuration
    ) {
        // Generate fresh tips every time the break modal opens
        if (eyeTipEl) {
            eyeTipEl.textContent = pickTip(eyeTips);
        }

        if (postureTipEl) {
            postureTipEl.textContent = pickTip(postureTips);
        }

        if (breakModalEyebrowEl) {
            breakModalEyebrowEl.textContent =
                `${formatDurationText(activeBreakDuration).toUpperCase()} RESET`;
        }

        if (breakModalDescriptionEl) {
            breakModalDescriptionEl.textContent =
                breakType === "Manual"
                    ? `You started a manual ${formatDurationText(activeBreakDuration)} screen break.`
                    : `You've completed ${formatDurationPhrase(completedFocusSeconds)} of screen time.`;
        }

        if (breakPostponeActionsEl) {
            breakPostponeActionsEl.classList.toggle(
                "hidden",
                breakType !== "Automatic"
            );
        }

        // Show the break timer
        if (breakTimerEl) {
            breakTimerEl.textContent = formatTime(activeBreakDuration);
        }

        // Rotate one suggested reset activity per break across both automatic and manual breaks,
        // persisting the next rotation index so refreshes continue seamlessly.
        const suggestedIndex =
            nextSuggestedResetIndex % RESET_ACTIVITIES.length;
        currentSuggestedResetIndex = suggestedIndex;
        nextSuggestedResetIndex =
            (suggestedIndex + 1) % RESET_ACTIVITIES.length;
        saveResetRotationIndex(nextSuggestedResetIndex);
        renderActiveResetActivity(suggestedIndex, false);
        updateBreakProgressBar(activeBreakDuration);
        setResetOfflineMessageVisible(false);

        // Reset break state
        breakStarted = false;

        // Finally show the modal
        setModalVisibility(breakModalEl, true);
    }

    function hideBreakModal() {
        stopNotificationSound();
        setResetOfflineMessageVisible(false);
        setModalVisibility(breakModalEl, false);
    }

    function updateBreakTimerDisplay() {
        if (breakTimerEl) {
            breakTimerEl.textContent = formatTime(timeRemaining);
        }

        updateBreakProgressBar(timeRemaining);
    }

    function startBreak() {
        if (mode !== "break" || breakStarted) return;

        breakStarted = true;
        clearTimerInterval();

        if (timerStatusEl) {
            timerStatusEl.textContent =
                currentBreakType === "Manual"
                    ? "Manual break in progress. Give your eyes and posture a reset."
                    : "Break in progress. Give your eyes and posture a reset.";
        }

        updateButtonStates();

        timerInterval = setInterval(() => {
            if (timeRemaining > 0) {
                timeRemaining -= 1;
                updateBreakTimerDisplay();
                updateProgressRing();
            }

            if (timeRemaining <= 0) {
                completeBreak();
            }
        }, 1000);
    }

    function completeBreak() {
        // Guard against duplicate break completion calls once the active break has ended.
        if (mode !== "break") {
            return;
        }

        clearTimerInterval();
        stopNotificationSound();
        isRunning = false;
        breakStarted = false;

        const completedAt = new Date();
        const completedType = currentBreakType === "Manual"
            ? "Manual"
            : "Automatic";

        let completedRecord = null;

        if (activeBreakRecordId) {
            const existingRecord = stats.breakRecords.find(
                (entry) => entry && entry.id === activeBreakRecordId
            );

            // Prevent double-counting if this break record was already finalized.
            if (existingRecord && isTerminalBreakStatus(existingRecord.status)) {
                activeBreakRecordId = null;
                return;
            }

            completedRecord = resolveBreakRecordById(
                activeBreakRecordId,
                "completed",
                { resolvedAt: completedAt.toISOString() }
            );
        } else {
            // Defensive fallback if break started without an active record id
            completedRecord = upsertBreakRecord(
                {
                    id: generateBreakRecordId(completedType),
                    breakNumber: allocateNextBreakNumber(),
                    type: completedType,
                    status: "completed",
                    createdAt: completedAt.toISOString(),
                    resolvedAt: completedAt.toISOString()
                },
                { persist: true, refreshUI: true }
            );
        }

        // Break completion is now finalized and saved independently of feedback.
        // Move out of "break" mode so duplicate completions or skips cannot occur.
        mode = "feedback";
        activeBreakRecordId = null;

        lastCompletedBreak = {
            breakId: completedRecord ? completedRecord.id : null,
            breakNumber:
                completedRecord && completedRecord.breakNumber
                    ? completedRecord.breakNumber
                    : null,
            breakType: completedType
        };

        updateStatistics();
        saveData();
        syncProgressHistory({
            breaksDelta: 1,
            timestamp: completedAt.toISOString()
        });

        if (timerStatusEl) {
            timerStatusEl.textContent =
                "Break complete! Share how you feel or skip to return to the dashboard.";
        }

        hideBreakModal();
        showBreakCompleteModal();
        updateButtonStates();
    }

    function skipBreak() {
        if (mode !== "break") {
            return;
        }

        stopNotificationSound();
        clearTimerInterval();
        isRunning = false;
        breakStarted = false;

        if (activeBreakRecordId) {
            // Skipped automatic breaks count as incomplete automatic opportunities;
            // skipped/cancelled manual breaks never count as completed manual breaks.
            const targetStatus =
                currentBreakType === "Manual" ? "cancelled" : "skipped";
            resolveBreakRecordById(activeBreakRecordId, targetStatus);
        }

        hideBreakModal();

        mode = "focus";
        currentBreakType = "Automatic";
        activeBreakRecordId = null;
        activeFocusDuration = configuredFocusDuration;
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeFocusDuration;
        currentSessionFocusSeconds = 0;

        if (timerModeEl) {
            timerModeEl.textContent = "FOCUS SESSION";
        }

        if (timerStatusEl) {
            timerStatusEl.textContent =
                "Break skipped. Your next break will appear after the next focus session.";
        }

        updateTimerDisplay();
        updateStatistics();
        updateButtonStates();
        saveData();
        syncProgressHistory();
    }


    /* =======================================================
       8. BREAK COMPLETE / FEELING FEEDBACK
       ======================================================= */

    function setFeedbackStatusMessage(message = "", type = "") {
        if (!feedbackStatusMessageEl) return;

        feedbackStatusMessageEl.textContent = message;
        feedbackStatusMessageEl.classList.remove("is-error", "is-success");

        if (!message) {
            feedbackStatusMessageEl.classList.add("hidden");
            return;
        }

        feedbackStatusMessageEl.classList.remove("hidden");

        if (type === "error") {
            feedbackStatusMessageEl.classList.add("is-error");
        } else if (type === "success") {
            feedbackStatusMessageEl.classList.add("is-success");
        }
    }

    function clearFeedbackAutoCloseTimeout() {
        if (feedbackAutoCloseTimeout !== null) {
            clearTimeout(feedbackAutoCloseTimeout);
            feedbackAutoCloseTimeout = null;
        }
    }

    function showBreakCompleteModal() {
        clearFeedbackAutoCloseTimeout();
        setModalVisibility(breakCompleteModalEl, true);
        clearFeelingSelection();
    }

    function hideBreakCompleteModal() {
        clearFeedbackAutoCloseTimeout();
        setModalVisibility(breakCompleteModalEl, false);
    }

    function prepareFreshFocusSession() {
        mode = "focus";
        currentBreakType = "Automatic";
        activeFocusDuration = configuredFocusDuration;
        activeBreakDuration = configuredBreakDuration;
        timeRemaining = activeFocusDuration;
        currentSessionFocusSeconds = 0;
        isRunning = false;
        breakStarted = false;
        lastCompletedBreak = {
            breakId: null,
            breakNumber: null,
            breakType: "Automatic"
        };

        if (timerModeEl) {
            timerModeEl.textContent = "FOCUS SESSION";
        }

        updateTimerDisplay();
        updateButtonStates();
    }

    function closeFeedbackModalToDashboard() {
        // Closing or skipping feedback never removes or modifies the completed break record
        // and never creates a feedback entry.
        hideBreakCompleteModal();
        clearFeelingSelection();
        prepareFreshFocusSession();

        if (timerStatusEl) {
            timerStatusEl.textContent =
                `Break completed! Click Start when you're ready for your next ${formatDurationText(activeFocusDuration)} focus session.`;
        }
    }

    function clearFeelingSelection() {
        selectedFeeling = null;
        feedbackSubmitted = false;

        feelingButtons.forEach((button) => {
            button.classList.remove("selected");
            button.setAttribute("aria-checked", "false");
            button.disabled = false;
        });

        if (submitFeelingBtn) {
            submitFeelingBtn.disabled = false;
            submitFeelingBtn.textContent = "Submit";
        }

        setFeedbackStatusMessage("");
    }

    function selectFeeling(button) {
        if (!button || feedbackSubmitted) return;

        selectedFeeling = button.dataset.feeling || null;

        feelingButtons.forEach((option) => {
            const isSelected = option === button;

            option.classList.toggle("selected", isSelected);
            option.setAttribute("aria-checked", String(isSelected));
        });

        setFeedbackStatusMessage("");
    }

    function submitFeeling(event) {
        if (event) event.preventDefault();

        // Prevent duplicate submissions for the same completed break.
        if (feedbackSubmitted) {
            setFeedbackStatusMessage(
                "Feedback already submitted for this break!",
                "success"
            );
            return;
        }

        if (!selectedFeeling) {
            const validationMessage =
                "Please select how you feel before submitting feedback.";
            setFeedbackStatusMessage(validationMessage, "error");

            if (timerStatusEl) {
                timerStatusEl.textContent = validationMessage;
            }
            return;
        }

        const now = new Date();
        const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        const timeLabel = now.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            second: "2-digit"
        });

        const lastCompletedBreakNum = normalizePositiveInteger(
            lastCompletedBreak.breakNumber
        );
        const linkedBreakRecord =
            (lastCompletedBreak.breakId &&
                stats.breakRecords.find(
                    (record) =>
                        record && record.id === lastCompletedBreak.breakId
                )) ||
            (lastCompletedBreakNum &&
                stats.breakRecords.find(
                    (record) =>
                        record && record.breakNumber === lastCompletedBreakNum
                )) ||
            null;

        const linkedBreakId = linkedBreakRecord
            ? linkedBreakRecord.id
            : lastCompletedBreak.breakId || null;
        const linkedBreakNumber =
            (linkedBreakRecord &&
                normalizePositiveInteger(linkedBreakRecord.breakNumber)) ||
            lastCompletedBreakNum ||
            null;
        const linkedBreakType = linkedBreakRecord
            ? linkedBreakRecord.type === "manual"
                ? "Manual"
                : "Automatic"
            : lastCompletedBreak.breakType || "Automatic";

        // Feedback submission only links to an existing completed break record;
        // it never creates a new break record or controls break counting.
        if (!linkedBreakRecord || linkedBreakRecord.status !== "completed") {
            const missingBreakMessage =
                "No completed break is linked to this feedback.";
            setFeedbackStatusMessage(missingBreakMessage, "error");
            return;
        }

        // Prevent duplicate feedback records for the same break record.
        const duplicateFeedback =
            Boolean(linkedBreakRecord.feedbackId) ||
            stats.feelingHistory.some(
                (entry) =>
                    entry &&
                    ((linkedBreakId && entry.breakId === linkedBreakId) ||
                        (linkedBreakNumber &&
                            entry.breakNumber === linkedBreakNumber))
            );

        if (duplicateFeedback) {
            feedbackSubmitted = true;
            setFeedbackStatusMessage(
                "Feedback already submitted for this break!",
                "success"
            );
            return;
        }

        const nextFeedbackNumber =
            stats.feelingHistory.reduce((maxNum, entry) => {
                const entryNum = safeNumber(entry?.feedbackNumber, 0);
                return Math.max(maxNum, entryNum);
            }, stats.feelingHistory.length) + 1;

        const feedbackId = `FB-${String(nextFeedbackNumber).padStart(4, "0")}`;

        const feedbackRecord = {
            feedbackId,
            feedbackNumber: nextFeedbackNumber,
            breakId: linkedBreakId,
            breakNumber: linkedBreakNumber,
            breakType: linkedBreakType,
            date: dateKey,
            time: timeLabel,
            timestamp: now.toISOString(),
            feeling: selectedFeeling,
            feelingLabel: FEELING_LABELS[selectedFeeling] || selectedFeeling
        };

        try {
            stats.feelingHistory.push(feedbackRecord);
            if (linkedBreakRecord) {
                linkedBreakRecord.feedbackId = feedbackId;
            }

            const savedOk = saveData();
            if (!savedOk) {
                stats.feelingHistory.pop();
                if (linkedBreakRecord) {
                    linkedBreakRecord.feedbackId = null;
                }
                throw new Error("Unable to persist feedback.");
            }

            if (typeof window.recordBreakFeedback === "function") {
                window.recordBreakFeedback(feedbackRecord);
            }

            enforceMaxFeedbackHistoryEntries();
        } catch (error) {
            const errorMessage =
                "Could not save feedback. Please try again.";
            setFeedbackStatusMessage(errorMessage, "error");

            if (timerStatusEl) {
                timerStatusEl.textContent = errorMessage;
            }
            return;
        }

        feedbackSubmitted = true;

        updateStatistics();
        syncProgressHistory();
        syncFeedbackHistoryUI();

        feelingButtons.forEach((button) => {
            button.disabled = true;
        });

        if (submitFeelingBtn) {
            submitFeelingBtn.disabled = true;
            submitFeelingBtn.textContent = "Feedback Submitted";
        }

        const successMessage = "Feedback submitted successfully!";
        setFeedbackStatusMessage(successMessage, "success");

        if (timerStatusEl) {
            timerStatusEl.textContent =
                "Feedback submitted successfully! Ready for your next focus session.";
        }

        clearFeedbackAutoCloseTimeout();
        feedbackAutoCloseTimeout = setTimeout(() => {
            feedbackAutoCloseTimeout = null;
            hideBreakCompleteModal();
            clearFeelingSelection();
            prepareFreshFocusSession();

            if (timerStatusEl) {
                timerStatusEl.textContent =
                    `Feedback saved! Click Start when you're ready for your next ${formatDurationText(activeFocusDuration)} focus session.`;
            }
        }, 900);
    }

    function resumeFocus() {
        hideBreakCompleteModal();
        clearFeelingSelection();
        prepareFreshFocusSession();

        if (timerStatusEl) {
            timerStatusEl.textContent =
                "Ready for another focused session.";
        }

        // Start a fresh 20-minute focus session immediately.
        startTimer();
    }


    /* =======================================================
       9. TIPS
       ======================================================= */

    function pickTip(array, previousText = "") {
        if (!array.length) return "";

        const choices = array.filter((tip) => tip !== previousText);
        const source = choices.length ? choices : array;

        return source[Math.floor(Math.random() * source.length)];
    }

    function updateTips() {
        if (eyeTipEl) {
            eyeTipEl.textContent =
                pickTip(eyeTips, eyeTipEl.textContent);
        }

        if (postureTipEl) {
            postureTipEl.textContent =
                pickTip(postureTips, postureTipEl.textContent);
        }

        if (wellnessTipEl) {
            wellnessTipEl.textContent =
                pickTip(wellnessTips, wellnessTipEl.textContent);
        }
    }


    /* =======================================================
       10. AUDIO NOTIFICATION
       ======================================================= */

    let fallbackNotificationAudio = null;

    function stopAudioElement(audio) {
        if (!audio) return;

        try {
            audio.pause();
            audio.currentTime = 0;
        } catch (error) {
            // Safely ignore errors if audio metadata is not ready yet.
        }
    }

    function stopNotificationSound() {
        stopAudioElement(audioNotificationEl);

        if (fallbackNotificationAudio) {
            stopAudioElement(fallbackNotificationAudio);
            fallbackNotificationAudio = null;
        }

        try {
            document.querySelectorAll("audio").forEach((audioEl) => {
                if (audioEl !== audioNotificationEl) {
                    stopAudioElement(audioEl);
                }
            });
        } catch (error) {
            // Audio cleanup should never interrupt app flow.
        }
    }

    function playNotification() {
        if (!soundEnabled) {
            stopNotificationSound();
            return;
        }

        try {
            // Stop any currently playing notification to prevent overlaps.
            stopNotificationSound();

            if (audioNotificationEl) {
                const sourceEl = audioNotificationEl.querySelector("source");
                if (
                    sourceEl &&
                    sourceEl.getAttribute("src") !== NOTIFICATION_AUDIO_PATH
                ) {
                    sourceEl.setAttribute("src", NOTIFICATION_AUDIO_PATH);
                    audioNotificationEl.load();
                } else if (!sourceEl && !audioNotificationEl.getAttribute("src")) {
                    audioNotificationEl.setAttribute("src", NOTIFICATION_AUDIO_PATH);
                }

                audioNotificationEl.currentTime = 0;

                const playPromise = audioNotificationEl.play();

                if (playPromise && typeof playPromise.catch === "function") {
                    playPromise.catch(() => {
                        // Browser autoplay/audio restrictions should not
                        // interrupt the timer application.
                    });
                }
            } else {
                fallbackNotificationAudio = new Audio(NOTIFICATION_AUDIO_PATH);
                fallbackNotificationAudio.currentTime = 0;
                const playPromise = fallbackNotificationAudio.play();
                if (playPromise && typeof playPromise.catch === "function") {
                    playPromise.catch(() => {});
                }
            }
        } catch (error) {
            // Audio is optional; the visual notification still works.
        }
    }


    /* =======================================================
       11. STATISTICS
       ======================================================= */

    function calculateBreakAdherence() {
        const metrics = calculateBreakTrackerMetrics(stats.breakRecords);
        return clamp(metrics.automaticAdherenceExact, 0, 100);
    }

    function calculateSessionCompletion() {
        // Simple productivity indicator:
        // 5 completed sessions represents a full daily target.
        return clamp(
            (stats.sessionsCompleted / 5) * 100,
            0,
            100
        );
    }

    function calculateConsistency() {
        // A simple consistency indicator based on recent activity.
        // It is deliberately a product metric, not a medical measure.
        const activity =
            stats.sessionsCompleted +
            stats.automaticBreaksCompleted;

        return clamp((activity / 10) * 100, 0, 100);
    }

    function calculateFocusHealth() {
        const sessionCompletion =
            calculateSessionCompletion();

        const breakAdherence =
            calculateBreakAdherence();

        const consistency =
            calculateConsistency();

        const score =
            (sessionCompletion * 0.40) +
            (breakAdherence * 0.30) +
            (consistency * 0.30);

        return Math.round(clamp(score, 0, 100));
    }

    function updateStatistics() {
        // Sync break counts from deduplicated genuine break records before rendering
        // so genuine storage is never mutated by demonstration records.
        const breakMetrics = syncBreakStatsFromRecords();
        const demoBridge =
            typeof window !== "undefined" ? window.focusGuardDemo : null;
        const hasDemoData = Boolean(
            demoBridge &&
            typeof demoBridge.isLoaded === "function" &&
            demoBridge.isLoaded()
        );

        const demoToday = hasDemoData
            ? demoBridge.getTodaySummary()
            : {
                sessions: 0,
                breaks: 0,
                automaticBreaks: 0,
                manualBreaks: 0,
                eligibleAutomaticOpportunities: 0,
                focusSeconds: 0
            };

        const todayBreakMetrics = hasDemoData
            ? calculateBreakTrackerMetrics([
                ...stats.breakRecords,
                ...demoBridge.getTodayBreakRecords()
            ])
            : breakMetrics;

        const breakTypesMetrics = hasDemoData
            ? calculateBreakTrackerMetrics([
                ...stats.breakRecords,
                ...demoBridge.getBreakRecords()
            ])
            : breakMetrics;

        const displaySessions =
            stats.sessionsCompleted + (Number(demoToday.sessions) || 0);
        const displayBreaks =
            stats.breaksCompleted + (Number(demoToday.breaks) || 0);
        const displayFocusSeconds =
            stats.totalFocusSeconds + (Number(demoToday.focusSeconds) || 0);
        const displayAutomaticBreaks =
            stats.automaticBreaksCompleted +
            (Number(demoToday.automaticBreaks) || 0);

        const breakAdherence = clamp(
            todayBreakMetrics.automaticAdherenceExact,
            0,
            100
        );

        const focusMinutes =
            secondsToDisplayMinutes(displayFocusSeconds);

        if (sessionsCountEl) {
            sessionsCountEl.textContent =
                String(displaySessions);
        }

        if (breaksCountEl) {
            breaksCountEl.textContent =
                String(displayBreaks);
        }

        if (focusMinutesEl) {
            focusMinutesEl.textContent =
                `${focusMinutes} min`;
        }

        if (breakAdherenceEl) {
            breakAdherenceEl.textContent =
                `${Math.round(breakAdherence)}%`;
        }

        // Today's Progress
        if (progressSessionsEl) {
            progressSessionsEl.textContent =
                String(displaySessions);
        }

        if (progressBreaksEl) {
            progressBreaksEl.textContent =
                String(displayBreaks);
        }

        if (progressFocusMinutesEl) {
            progressFocusMinutesEl.textContent =
                String(focusMinutes);
        }

        if (progressBreakAdherenceEl) {
            progressBreakAdherenceEl.textContent =
                `${Math.round(breakAdherence)}%`;
        }

        if (todayProgressPercentageEl) {
            todayProgressPercentageEl.textContent =
                `${Math.round(breakAdherence)}%`;
        }

        if (todayProgressFillEl) {
            todayProgressFillEl.style.width =
                `${breakAdherence}%`;
        }

        const todayProgressTrack =
            document.querySelector(".today-progress-track");

        if (todayProgressTrack) {
            todayProgressTrack.setAttribute(
                "aria-valuenow",
                String(Math.round(breakAdherence))
            );
        }

        // Focus Health
        const focusHealth = hasDemoData
            ? Math.round(
                clamp(
                    clamp((displaySessions / 5) * 100, 0, 100) * 0.40 +
                    breakAdherence * 0.30 +
                    clamp(
                        ((displaySessions + displayAutomaticBreaks) / 10) * 100,
                        0,
                        100
                    ) * 0.30,
                    0,
                    100
                )
            )
            : calculateFocusHealth();

        if (focusHealthScoreEl) {
            focusHealthScoreEl.textContent =
                String(focusHealth);
        }

        if (focusHealthProgressEl) {
            focusHealthProgressEl.style.width =
                `${focusHealth}%`;
        }

        const healthTrack =
            document.querySelector(
                ".health-progress-wrapper .progress-track"
            );

        if (healthTrack) {
            healthTrack.setAttribute(
                "aria-valuenow",
                String(focusHealth)
            );
        }

        document.documentElement.style.setProperty(
            "--health-progress",
            `${focusHealth}%`
        );

        document.documentElement.style.setProperty(
            "--today-progress",
            `${breakAdherence}%`
        );

        // Break Types Breakdown (Automatic Adherence & Manual Share)
        const automaticCount = breakTypesMetrics.completedAutomaticBreaks;
        const eligibleAutoOpportunities =
            breakTypesMetrics.totalEligibleAutomaticOpportunities;
        const manualCount = breakTypesMetrics.completedManualBreaks;
        const totalCompletedBreaks = breakTypesMetrics.totalCompletedBreaks;

        const automaticAdherenceLabel = formatBreakPercentage(
            breakTypesMetrics.automaticAdherenceExact
        );
        const manualShareLabel = formatBreakPercentage(
            breakTypesMetrics.manualShareExact
        );

        if (breakTypesTotalCountEl) {
            breakTypesTotalCountEl.textContent = String(totalCompletedBreaks);
        }

        if (automaticBreaksCountEl) {
            automaticBreaksCountEl.textContent = String(automaticCount);
        }

        if (manualBreaksCountEl) {
            manualBreaksCountEl.textContent = String(manualCount);
        }

        if (automaticBreaksPctEl) {
            automaticBreaksPctEl.textContent = automaticAdherenceLabel;
        }

        if (automaticBreaksRatioEl) {
            automaticBreaksRatioEl.textContent =
                `(${automaticCount} / ${eligibleAutoOpportunities})`;
        }

        if (manualBreaksPctEl) {
            manualBreaksPctEl.textContent = manualShareLabel;
        }

        if (manualBreaksRatioEl) {
            manualBreaksRatioEl.textContent =
                `(${manualCount} / ${totalCompletedBreaks})`;
        }

        if (breakTypesBarAutomaticEl) {
            breakTypesBarAutomaticEl.style.width =
                `${breakTypesMetrics.automaticCompletedShareExact}%`;
        }

        if (breakTypesBarManualEl) {
            breakTypesBarManualEl.style.width =
                `${breakTypesMetrics.manualShareExact}%`;
        }

        if (breakTypesBarTrackEl) {
            breakTypesBarTrackEl.setAttribute(
                "aria-label",
                `Automatic break adherence: ${automaticAdherenceLabel} (${automaticCount} of ${eligibleAutoOpportunities} eligible opportunities). Manual break share: ${manualShareLabel} (${manualCount} of ${totalCompletedBreaks} completed breaks).`
            );
        }

        if (breakTypesInsightEl) {
            if (
                totalCompletedBreaks === 0 &&
                eligibleAutoOpportunities === 0 &&
                breakTypesMetrics.pendingAutomaticBreaks === 0
            ) {
                breakTypesInsightEl.textContent =
                    "Complete an automatic or manual break to analyze your break-taking habits.";
            } else {
                const insightParts = [
                    `Automatic adherence: ${automaticAdherenceLabel} (${automaticCount} / ${eligibleAutoOpportunities} eligible)`,
                    `Manual share: ${manualShareLabel} (${manualCount} / ${totalCompletedBreaks} completed)`
                ];

                if (breakTypesMetrics.pendingAutomaticBreaks > 0) {
                    insightParts.push(
                        `${breakTypesMetrics.pendingAutomaticBreaks} pending`
                    );
                }

                breakTypesInsightEl.textContent = insightParts.join(" · ");
            }
        }
    }


    /* =======================================================
       12. LOCAL STORAGE
       ======================================================= */

    function saveData() {
        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                    sessionsCompleted: stats.sessionsCompleted,
                    breaksCompleted: stats.breaksCompleted,
                    automaticBreaksCompleted: stats.automaticBreaksCompleted,
                    manualBreaksCompleted: stats.manualBreaksCompleted,
                    totalFocusSeconds: stats.totalFocusSeconds,
                    skippedBreaks: stats.skippedBreaks,
                    lastBreakNumber: stats.lastBreakNumber,
                    breakRecords: stats.breakRecords,
                    feelingHistory: stats.feelingHistory
                })
            );
            return true;
        } catch (error) {
            // Storage can be unavailable in some browser modes.
            return false;
        }
    }

    function loadData() {
        try {
            const saved =
                localStorage.getItem(STORAGE_KEY);

            if (!saved) return;

            const parsed = JSON.parse(saved);

            if (!parsed || typeof parsed !== "object") return;

            stats.sessionsCompleted =
                Math.max(
                    0,
                    Math.floor(
                        safeNumber(
                            parsed.sessionsCompleted,
                            0
                        )
                    )
                );

            stats.breaksCompleted =
                Math.max(
                    0,
                    Math.floor(
                        safeNumber(
                            parsed.breaksCompleted,
                            0
                        )
                    )
                );

            stats.manualBreaksCompleted =
                Math.max(
                    0,
                    Math.floor(
                        safeNumber(
                            parsed.manualBreaksCompleted,
                            0
                        )
                    )
                );

            stats.automaticBreaksCompleted =
                parsed.automaticBreaksCompleted !== undefined
                    ? Math.max(
                        0,
                        Math.floor(
                            safeNumber(parsed.automaticBreaksCompleted, 0)
                        )
                    )
                    : Math.max(
                        0,
                        stats.breaksCompleted - stats.manualBreaksCompleted
                    );

            stats.totalFocusSeconds =
                Math.max(
                    0,
                    Math.floor(
                        safeNumber(
                            parsed.totalFocusSeconds,
                            0
                        )
                    )
                );

            stats.skippedBreaks =
                Math.max(
                    0,
                    Math.floor(
                        safeNumber(
                            parsed.skippedBreaks,
                            0
                        )
                    )
                );

            stats.lastBreakNumber = Math.max(
                0,
                Math.floor(safeNumber(parsed.lastBreakNumber, 0))
            );

            if (Array.isArray(parsed.breakRecords)) {
                stats.breakRecords = deduplicateBreakRecords(
                    parsed.breakRecords
                );
            } else {
                // Preserve existing historical counts from legacy localStorage
                // without losing previous automatic, skipped, or manual break records.
                stats.breakRecords = buildLegacyBreakRecords({
                    automaticBreaksCompleted: stats.automaticBreaksCompleted,
                    skippedBreaks: stats.skippedBreaks,
                    manualBreaksCompleted: stats.manualBreaksCompleted
                });
            }

            const breakRecordById = new Map();
            stats.breakRecords.forEach((record) => {
                if (record && record.id) {
                    breakRecordById.set(record.id, record);
                }
            });

            if (Array.isArray(parsed.feelingHistory)) {
                const seenBreakIds = new Set();
                const seenBreakNumbers = new Set();
                const seenFeedbackIds = new Set();
                const seenFallbackKeys = new Set();

                stats.feelingHistory = parsed.feelingHistory
                    .filter((entry) => entry && !isLegacyTestRecord(entry))
                    .map((entry) => {
                        const feeling = entry.feeling || "neutral";
                        const ts = entry.timestamp ? new Date(entry.timestamp) : null;
                        const fallbackDate =
                            ts && !Number.isNaN(ts.getTime())
                                ? `${ts.getFullYear()}-${String(ts.getMonth() + 1).padStart(2, "0")}-${String(ts.getDate()).padStart(2, "0")}`
                                : "";
                        const fallbackTime =
                            ts && !Number.isNaN(ts.getTime())
                                ? ts.toLocaleTimeString("en-US", {
                                    hour: "numeric",
                                    minute: "2-digit",
                                    second: "2-digit"
                                })
                                : "";

                        const preservedBreakId =
                            typeof entry.breakId === "string" &&
                            entry.breakId.trim() !== ""
                                ? entry.breakId.trim()
                                : null;
                        const matchedBreak = preservedBreakId
                            ? breakRecordById.get(preservedBreakId) || null
                            : null;

                        // Preserve original internal breakNumber or resolve from its actual linked break record;
                        // never fabricate breakNumber from array position or feedbackNumber.
                        const preservedBreakNum =
                            normalizePositiveInteger(entry.breakNumber) ||
                            (matchedBreak &&
                                normalizePositiveInteger(
                                    matchedBreak.breakNumber
                                )) ||
                            null;

                        const preservedFeedbackNum = normalizePositiveInteger(
                            entry.feedbackNumber
                        );
                        const preservedFeedbackId =
                            typeof entry.feedbackId === "string" &&
                            entry.feedbackId.trim() !== ""
                                ? entry.feedbackId.trim()
                                : preservedFeedbackNum
                                    ? `FB-${String(preservedFeedbackNum).padStart(4, "0")}`
                                    : null;

                        return {
                            feedbackId: preservedFeedbackId,
                            feedbackNumber: preservedFeedbackNum,
                            breakId: preservedBreakId,
                            breakNumber: preservedBreakNum,
                            breakType:
                                entry.breakType === "Manual"
                                    ? "Manual"
                                    : "Automatic",
                            date: fallbackDate || entry.date || "",
                            time: entry.time || fallbackTime,
                            timestamp: entry.timestamp || "",
                            feeling,
                            feelingLabel:
                                entry.feelingLabel ||
                                FEELING_LABELS[feeling] ||
                                feeling
                        };
                    })
                    .filter((entry) => {
                        const fallbackKey =
                            entry.timestamp ||
                            `${entry.date}-${entry.time}-${entry.breakType}-${entry.feeling}`;

                        if (
                            (entry.breakId && seenBreakIds.has(entry.breakId)) ||
                            (entry.breakNumber &&
                                seenBreakNumbers.has(entry.breakNumber)) ||
                            (entry.feedbackId &&
                                seenFeedbackIds.has(entry.feedbackId)) ||
                            (!entry.breakId &&
                                !entry.breakNumber &&
                                !entry.feedbackId &&
                                seenFallbackKeys.has(fallbackKey))
                        ) {
                            return false;
                        }

                        if (entry.breakId) seenBreakIds.add(entry.breakId);
                        if (entry.breakNumber) {
                            seenBreakNumbers.add(entry.breakNumber);
                        }
                        if (entry.feedbackId) {
                            seenFeedbackIds.add(entry.feedbackId);
                        }
                        seenFallbackKeys.add(fallbackKey);
                        return true;
                    });
            }

            // Initialize continuous lifetime break counter across all historical sources
            stats.lastBreakNumber = Math.max(
                stats.lastBreakNumber,
                getHighestStoredBreakNumber()
            );
            syncBreakStatsFromRecords();
            enforceMaxFeedbackHistoryEntries();
        } catch (error) {
            // Start safely with default values if stored data is invalid.
            stats = {
                sessionsCompleted: 0,
                breaksCompleted: 0,
                automaticBreaksCompleted: 0,
                manualBreaksCompleted: 0,
                totalFocusSeconds: 0,
                skippedBreaks: 0,
                lastBreakNumber: 0,
                breakRecords: [],
                feelingHistory: []
            };
        }
    }


    /* =======================================================
       13. DARK MODE
       ======================================================= */

    function updateThemeButton() {
        const isDark =
            document.body.classList.contains("dark-mode");

        if (themeToggleBtn) {
            themeToggleBtn.setAttribute(
                "aria-pressed",
                String(isDark)
            );

            const icon = themeToggleBtn.querySelector("span");

            if (icon) {
                icon.textContent = isDark ? "☀️" : "🌙";
            }

            themeToggleBtn.setAttribute(
                "aria-label",
                isDark
                    ? "Switch to light mode"
                    : "Switch to dark mode"
            );
        }

        const activeTheme = isDark ? "dark" : "light";
        settingsThemeButtons.forEach((button) => {
            const isSelected =
                button.getAttribute("data-theme-choice") === activeTheme;
            button.classList.toggle("is-selected", isSelected);
            button.setAttribute("aria-checked", String(isSelected));
        });
    }

    function setTheme(theme) {
        const normalizedTheme = theme === "dark" ? "dark" : "light";
        document.body.classList.toggle("dark-mode", normalizedTheme === "dark");

        try {
            localStorage.setItem(THEME_KEY, normalizedTheme);
        } catch (error) {
            // Theme still works for the current session.
        }

        updateThemeButton();
    }

    function applySavedTheme() {
        try {
            const savedTheme =
                localStorage.getItem(THEME_KEY);

            if (savedTheme === "dark") {
                document.body.classList.add("dark-mode");
            } else {
                document.body.classList.remove("dark-mode");
            }
        } catch (error) {
            // Use default light theme.
        }

        updateThemeButton();
    }

    function toggleTheme() {
        const isDark =
            document.body.classList.contains("dark-mode");
        setTheme(isDark ? "light" : "dark");
    }


    /* =======================================================
       14. SETTINGS
       ======================================================= */

    function updateSoundSettingUI() {
        if (settingsSoundToggleBtn) {
            settingsSoundToggleBtn.setAttribute(
                "aria-checked",
                String(soundEnabled)
            );
        }

        if (settingsSoundStateEl) {
            settingsSoundStateEl.textContent = soundEnabled ? "On" : "Off";
        }
    }

    function loadSoundPreference() {
        try {
            const savedSound = localStorage.getItem(SOUND_KEY);
            if (savedSound === "false") {
                soundEnabled = false;
            } else if (savedSound === "true") {
                soundEnabled = true;
            }
        } catch (error) {
            soundEnabled = true;
        }

        updateSoundSettingUI();
    }

    function setSoundEnabled(enabled) {
        soundEnabled = Boolean(enabled);

        if (!soundEnabled) {
            stopNotificationSound();
        }

        try {
            localStorage.setItem(SOUND_KEY, String(soundEnabled));
        } catch (error) {
            // Sound preference still applies for the current session.
        }

        updateSoundSettingUI();
    }

    function toggleSoundPreference() {
        setSoundEnabled(!soundEnabled);
    }

    function isValidStoredFocusDuration(seconds) {
        return (
            Number.isInteger(seconds) &&
            (ALLOWED_FOCUS_DURATIONS.has(seconds) ||
                seconds === DEFAULT_FOCUS_DURATION)
        );
    }

    function isValidStoredBreakDuration(seconds) {
        return (
            Number.isInteger(seconds) &&
            (ALLOWED_BREAK_DURATIONS.has(seconds) ||
                seconds === DEFAULT_BREAK_DURATION)
        );
    }

    function syncGlobalTimerConfig() {
        if (typeof window !== "undefined") {
            window.FOCUSGUARD_TIMER_CONFIG = {
                TEST_MODE,
                TIMER_CONFIG,
                ACTIVE_TIMER_CONFIG: Object.freeze({
                    focusSeconds: configuredFocusDuration,
                    breakSeconds: configuredBreakDuration
                })
            };
        }
    }

    function loadTimerDurationSettings() {
        configuredFocusDuration = DEFAULT_FOCUS_DURATION;
        configuredBreakDuration = DEFAULT_BREAK_DURATION;

        try {
            const raw = localStorage.getItem(TIMER_SETTINGS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                const savedFocus = Number(parsed?.focusSeconds);
                const savedBreak = Number(parsed?.breakSeconds);

                if (isValidStoredFocusDuration(savedFocus)) {
                    configuredFocusDuration = savedFocus;
                }
                if (isValidStoredBreakDuration(savedBreak)) {
                    configuredBreakDuration = savedBreak;
                }
            }
        } catch (error) {
            configuredFocusDuration = DEFAULT_FOCUS_DURATION;
            configuredBreakDuration = DEFAULT_BREAK_DURATION;
        }

        activeFocusDuration = configuredFocusDuration;
        activeBreakDuration = configuredBreakDuration;
        syncGlobalTimerConfig();
    }

    function setSettingsSaveStatus(message = "", type = "") {
        if (!settingsSaveStatusEl) return;

        settingsSaveStatusEl.textContent = message;
        settingsSaveStatusEl.classList.remove("is-success", "is-error");

        if (!message) {
            settingsSaveStatusEl.classList.add("hidden");
            return;
        }

        settingsSaveStatusEl.classList.remove("hidden");
        if (type === "success") {
            settingsSaveStatusEl.classList.add("is-success");
        } else if (type === "error") {
            settingsSaveStatusEl.classList.add("is-error");
        }
    }

    function syncSettingsDurationsUI() {
        if (settingsFocusDurationEl) {
            settingsFocusDurationEl.value = ALLOWED_FOCUS_DURATIONS.has(
                configuredFocusDuration
            )
                ? String(configuredFocusDuration)
                : "";
        }

        if (settingsBreakDurationEl) {
            settingsBreakDurationEl.value = ALLOWED_BREAK_DURATIONS.has(
                configuredBreakDuration
            )
                ? String(configuredBreakDuration)
                : String(DEFAULT_BREAK_DURATION);
        }

        if (settingsDurationNoteEl) {
            const activeFocusLabel = formatDurationPhrase(
                configuredFocusDuration
            );
            const activeBreakLabel = formatDurationPhrase(
                configuredBreakDuration
            );
            const isDemoDefault =
                TEST_MODE &&
                configuredFocusDuration === DEFAULT_FOCUS_DURATION &&
                configuredBreakDuration === DEFAULT_BREAK_DURATION;

            if (isDemoDefault) {
                const normalFocusLabel = formatDurationPhrase(
                    TIMER_CONFIG.normal.focusSeconds
                );
                const normalBreakLabel = formatDurationPhrase(
                    TIMER_CONFIG.normal.breakSeconds
                );
                settingsDurationNoteEl.textContent = `Active timer: ${activeFocusLabel} focus / ${activeBreakLabel} break (demo default). Normal configuration: ${normalFocusLabel} focus / ${normalBreakLabel} break.`;
            } else {
                settingsDurationNoteEl.textContent = `Active timer: ${activeFocusLabel} focus / ${activeBreakLabel} break. Saved durations apply safely to the next session.`;
            }
        }
    }

    function clearSettingsAutoCloseTimeout() {
        if (settingsAutoCloseTimeout !== null) {
            clearTimeout(settingsAutoCloseTimeout);
            settingsAutoCloseTimeout = null;
        }
    }

    function saveTimerDurationSettings(event) {
        if (event) {
            event.preventDefault();
        }

        clearSettingsAutoCloseTimeout();

        const rawFocus = settingsFocusDurationEl
            ? String(settingsFocusDurationEl.value).trim()
            : "";
        const rawBreak = settingsBreakDurationEl
            ? String(settingsBreakDurationEl.value).trim()
            : "";

        let nextFocusSeconds = null;
        if (
            rawFocus === "" &&
            !ALLOWED_FOCUS_DURATIONS.has(configuredFocusDuration) &&
            configuredFocusDuration === DEFAULT_FOCUS_DURATION
        ) {
            // Preserve the untouched demo focus duration when only Break Duration is customized.
            nextFocusSeconds = configuredFocusDuration;
        } else {
            const parsedFocus = Number(rawFocus);
            if (
                rawFocus !== "" &&
                Number.isInteger(parsedFocus) &&
                ALLOWED_FOCUS_DURATIONS.has(parsedFocus)
            ) {
                nextFocusSeconds = parsedFocus;
            }
        }

        const parsedBreak = Number(rawBreak);
        const nextBreakSeconds =
            rawBreak !== "" &&
            Number.isInteger(parsedBreak) &&
            ALLOWED_BREAK_DURATIONS.has(parsedBreak)
                ? parsedBreak
                : null;

        if (nextFocusSeconds === null || nextBreakSeconds === null) {
            setSettingsSaveStatus(
                "Please choose supported focus and break durations.",
                "error"
            );
            return;
        }

        configuredFocusDuration = nextFocusSeconds;
        configuredBreakDuration = nextBreakSeconds;
        syncGlobalTimerConfig();

        try {
            localStorage.setItem(
                TIMER_SETTINGS_KEY,
                JSON.stringify({
                    focusSeconds: configuredFocusDuration,
                    breakSeconds: configuredBreakDuration
                })
            );
        } catch (error) {
            setSettingsSaveStatus(
                "Unable to save settings. Please try again.",
                "error"
            );
            return;
        }

        const hasActiveFocusSession =
            mode === "focus" && (isRunning || currentSessionFocusSeconds > 0);
        const hasActiveBreakSession = mode === "break";

        if (mode === "focus" && !hasActiveFocusSession) {
            activeFocusDuration = configuredFocusDuration;
            timeRemaining = activeFocusDuration;
        }

        if (!hasActiveBreakSession) {
            activeBreakDuration = configuredBreakDuration;
        }

        if (mode === "focus") {
            updateTimerDisplay();
        }

        syncSettingsDurationsUI();
        setSettingsSaveStatus("Settings saved successfully.", "success");

        settingsAutoCloseTimeout = setTimeout(() => {
            settingsAutoCloseTimeout = null;
            closeSettingsModal();
        }, 600);
    }

    function openSettingsModal() {
        if (!settingsModalEl) return;

        clearSettingsAutoCloseTimeout();
        updateSoundSettingUI();
        updateThemeButton();
        syncSettingsDurationsUI();
        setSettingsSaveStatus("");

        setModalVisibility(settingsModalEl, true);
        settingsBtn?.setAttribute("aria-expanded", "true");
        closeSettingsBtn?.focus?.();
    }

    function closeSettingsModal() {
        if (!settingsModalEl) return;

        clearSettingsAutoCloseTimeout();
        setSettingsSaveStatus("");
        setModalVisibility(settingsModalEl, false);
        settingsBtn?.setAttribute("aria-expanded", "false");
        settingsBtn?.focus?.();
    }

    function handleSettings() {
        openSettingsModal();
    }


    /* =======================================================
       15. BUTTON STATES
       ======================================================= */

    function updateButtonStates() {
        if (startBtn) {
            startBtn.disabled =
                isRunning || mode !== "focus";
        }

        if (pauseBtn) {
            pauseBtn.disabled =
                !isRunning || mode !== "focus";
        }

        if (takeBreakBtn) {
            takeBreakBtn.disabled = mode === "break";
        }
    }


    /* =======================================================
       16. MODAL OVERLAY CLOSE
       ======================================================= */

    function handleModalOverlayClick(event) {
        const overlay =
            event.target.closest("[data-modal-close='true']");

        if (!overlay) return;

        /*
         * We allow closing the visual break modal, but skipping a
         * break is handled explicitly so statistics stay honest.
         */
        if (
            breakModalEl &&
            breakModalEl.contains(overlay)
        ) {
            skipBreak();
        }

        if (
            breakCompleteModalEl &&
            breakCompleteModalEl.contains(overlay)
        ) {
            closeFeedbackModalToDashboard();
        }

        if (
            testingNoteModalEl &&
            testingNoteModalEl.contains(overlay)
        ) {
            closeTestingNoteModal();
        }

        if (
            settingsModalEl &&
            settingsModalEl.contains(overlay)
        ) {
            closeSettingsModal();
        }
    }


    /* =======================================================
       17. EVENT LISTENERS
       ======================================================= */

    startBtn?.addEventListener("click", startTimer);
    pauseBtn?.addEventListener("click", pauseTimer);
    resetBtn?.addEventListener("click", resetTimer);
    takeBreakBtn?.addEventListener("click", takeBreakNow);

    skipBreakBtn?.addEventListener("click", () => {
        stopNotificationSound();
        skipBreak();
    });

    postpone2Btn?.addEventListener("click", () => {
        postponeCurrentBreak(2);
    });

    postpone5Btn?.addEventListener("click", () => {
        postponeCurrentBreak(5);
    });

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && pendingPostpone) {
            checkPendingPostponementDeadline();
        }
    });

    resetChooserEl?.addEventListener("click", (event) => {
        const choiceBtn = event.target.closest("[data-reset-index]");
        if (!choiceBtn) return;

        const chosenIndex = Number(choiceBtn.getAttribute("data-reset-index"));
        if (!Number.isNaN(chosenIndex)) {
            renderActiveResetActivity(chosenIndex, true);
        }
    });

    breakModalEl?.addEventListener("click", (event) => {
        const learnMoreLink = event.target.closest(".reset-learn-more-link");
        if (!learnMoreLink) return;

        if (!isBrowserOnline()) {
            event.preventDefault();
            setResetOfflineMessageVisible(true);
            return;
        }

        setResetOfflineMessageVisible(false);
    });

    window.addEventListener("online", () => {
        isNetworkOnline = true;
        setResetOfflineMessageVisible(false);
    });

    window.addEventListener("offline", () => {
        isNetworkOnline = false;
    });

    resumeBtn?.addEventListener("click", resumeFocus);

    skipFeedbackBtn?.addEventListener("click", closeFeedbackModalToDashboard);
    closeFeedbackBtn?.addEventListener("click", closeFeedbackModalToDashboard);

    feelingOptions?.addEventListener("click", (event) => {
        const button =
            event.target.closest(".feeling-option");

        if (button) {
            selectFeeling(button);
        }
    });

    breakQualityForm?.addEventListener(
        "submit",
        submitFeeling
    );

    submitFeelingBtn?.addEventListener("click", (event) => {
        event.preventDefault();
        submitFeeling(event);
    });

    themeToggleBtn?.addEventListener(
        "click",
        toggleTheme
    );

    settingsBtn?.addEventListener(
        "click",
        handleSettings
    );

    closeSettingsBtn?.addEventListener(
        "click",
        closeSettingsModal
    );

    settingsSoundToggleBtn?.addEventListener(
        "click",
        toggleSoundPreference
    );

    settingsThemeButtons.forEach((button) => {
        button.addEventListener("click", () => {
            const chosenTheme = button.getAttribute("data-theme-choice");
            if (chosenTheme) {
                setTheme(chosenTheme);
            }
        });
    });

    settingsDurationsForm?.addEventListener(
        "submit",
        saveTimerDurationSettings
    );

    settingsFocusDurationEl?.addEventListener("change", () => {
        setSettingsSaveStatus("");
    });

    settingsBreakDurationEl?.addEventListener("change", () => {
        setSettingsSaveStatus("");
    });

    testingNoteBtn?.addEventListener(
        "click",
        openTestingNoteModal
    );

    closeTestingNoteBtn?.addEventListener(
        "click",
        closeTestingNoteModal
    );

    document.addEventListener(
        "click",
        handleModalOverlayClick
    );

    window.addEventListener("pagehide", stopNotificationSound);
    window.addEventListener("beforeunload", stopNotificationSound);

    // Escape closes open auxiliary modals or the completed-break feedback modal without losing progress.
    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;

        if (
            settingsModalEl &&
            !settingsModalEl.classList.contains("hidden")
        ) {
            closeSettingsModal();
            return;
        }

        if (
            testingNoteModalEl &&
            !testingNoteModalEl.classList.contains("hidden")
        ) {
            closeTestingNoteModal();
            return;
        }

        if (
            breakCompleteModalEl &&
            !breakCompleteModalEl.classList.contains("hidden")
        ) {
            closeFeedbackModalToDashboard();
        }
    });


    /* =======================================================
       18. INITIALIZE APPLICATION
       ======================================================= */

    window.focusGuardBreakTracker = {
        getRecords: () => stats.breakRecords.map((record) => ({ ...record })),
        getMetrics: () => calculateBreakTrackerMetrics(stats.breakRecords),
        upsertRecord: (record) => upsertBreakRecord(record),
        postponeBreak: (recordId) => postponeBreakRecord(recordId),
        extendBreak: (recordId) => extendBreakRecord(recordId),
        resolveBreak: (recordId, status) =>
            resolveBreakRecordById(recordId, status)
    };

    loadData();
    loadTimerDurationSettings();
    applySavedTheme();
    loadSoundPreference();
    loadResetRotationIndex();
    syncSettingsDurationsUI();

    mode = "focus";
    currentBreakType = "Automatic";
    activeBreakRecordId = null;
    activeFocusDuration = configuredFocusDuration;
    activeBreakDuration = configuredBreakDuration;
    timeRemaining = activeFocusDuration;
    currentSessionFocusSeconds = 0;
    isRunning = false;
    breakStarted = false;

    updateTimerDisplay();
    updateStatistics();
    updateTips();
    updateButtonStates();
    syncProgressHistory();
    syncFeedbackHistoryUI();

    // The timer intentionally does NOT auto-start after refresh.
    setDefaultTimerStatus();

    // Resume any pending postponed break (or trigger immediately if its deadline already passed).
    restorePendingPostponement();
});
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        normalizeBreakType,
        normalizeBreakStatus,
        normalizeBreakRecord,
        deduplicateBreakRecords,
        roundBreakPercentage,
        formatBreakPercentage,
        calculateBreakTrackerMetrics,
        buildLegacyBreakRecords
    };
}
