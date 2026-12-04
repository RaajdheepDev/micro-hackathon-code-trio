/* =========================================================
   FOCUSGUARD - PROGRESS HISTORY & BREAK FEEDBACK HISTORY
   Persistent daily + hourly storage + charts + analytics
   ========================================================= */

const HISTORY_KEY = "focusGuardHistory";
const DEMO_DATA_KEY = "focusGuardDemoData";
const DEMO_INITIALIZED_KEY = "focusGuardDemoInitialized";
const DEMO_DATA_TAG = "DEMO DATA";
const LEGACY_TEST_SAMPLE_KEY = "focusGuardTestSampleHistory";
const FEEDBACK_HISTORY_WINDOW_DAYS = 21;
const MAX_FEEDBACK_HISTORY_ENTRIES = 21;
const ALLOWED_FEEDBACK_RANGES = [1, 7, 21];

let progressHistory = loadProgressHistory();
let demoData = null;
let progressChart = null;
let feedbackChart = null;
let feedbackChartResizeTimer = null;
let feedbackResizeListenerBound = false;
let historyView = "daily";
let currentHistoryRange = 7;
let currentFeedbackRange = FEEDBACK_HISTORY_WINDOW_DAYS;
let currentFeedbackChartType = "pie";

const FEEDBACK_META = {
    tired: { label: "Tired", emoji: "😫", badgeClass: "feeling-badge-tired" },
    neutral: { label: "Okay", emoji: "😐", badgeClass: "feeling-badge-neutral" },
    good: { label: "Good", emoji: "🙂", badgeClass: "feeling-badge-good" },
    great: { label: "Great", emoji: "😄", badgeClass: "feeling-badge-great" }
};


/* ---------------------------------------------------------
   Remove any leftover temporary test data while preserving
   all genuine user history and feedback.
   --------------------------------------------------------- */

function isLegacyTestEntry(record) {
    return Boolean(
        record &&
        (record.isTestData === true || record.dataTag === "TEST DATA")
    );
}

function cleanupLegacyTestData() {
    try {
        localStorage.removeItem(LEGACY_TEST_SAMPLE_KEY);
    } catch (error) {
        // Ignore storage restrictions.
    }

    let cleaned = false;

    Object.keys(progressHistory).forEach((dateKey) => {
        const record = progressHistory[dateKey];
        if (isLegacyTestEntry(record)) {
            delete progressHistory[dateKey];
            cleaned = true;
            return;
        }

        if (record && Array.isArray(record.feelingHistory)) {
            const genuine = record.feelingHistory.filter(
                (entry) => entry && !isLegacyTestEntry(entry)
            );
            if (genuine.length !== record.feelingHistory.length) {
                record.feelingHistory = genuine;
                cleaned = true;
            }
        }
    });

    if (cleaned) {
        saveProgressHistory();
    }
}


/* ---------------------------------------------------------
   Safely load user history from localStorage
   --------------------------------------------------------- */

function loadProgressHistory() {
    try {
        const raw = localStorage.getItem(HISTORY_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
        return {};
    }
}


/* ---------------------------------------------------------
   Dedicated Demo / Sample Data storage & generator
   (Completely isolated from genuine user history)
   --------------------------------------------------------- */

function isSampleDataEntry(record) {
    return Boolean(
        record &&
        (record.isSampleData === true || record.dataTag === DEMO_DATA_TAG)
    );
}

function loadDemoDataFromStorage() {
    try {
        const raw = localStorage.getItem(DEMO_DATA_KEY);
        if (!raw) return null;

        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            typeof parsed !== "object" ||
            parsed.isSampleData !== true ||
            !parsed.progressHistory ||
            typeof parsed.progressHistory !== "object" ||
            !Array.isArray(parsed.breakRecords) ||
            !Array.isArray(parsed.feelingHistory)
        ) {
            return null;
        }

        return parsed;
    } catch (error) {
        return null;
    }
}

function saveDemoDataToStorage(data) {
    try {
        localStorage.setItem(DEMO_DATA_KEY, JSON.stringify(data));
        return true;
    } catch (error) {
        return false;
    }
}

function isSampleDataLoaded() {
    return Boolean(
        demoData &&
        demoData.isSampleData === true &&
        demoData.progressHistory &&
        Array.isArray(demoData.breakRecords) &&
        Array.isArray(demoData.feelingHistory)
    );
}

function getSampleDayTemplates() {
    return [
        // Day 0 (Today): 2 sessions, 2 auto breaks (1 with feedback, 1 without), 1 manual break (with feedback)
        {
            dayOffset: 0,
            sessions: [
                { hour: 9, minute: 30, durationSeconds: 1200, breakStatus: "completed", feedback: "good" },
                { hour: 11, minute: 15, durationSeconds: 900, breakStatus: "completed" }
            ],
            manualBreaks: [
                { hour: 13, minute: 45, feedback: "great" }
            ]
        },
        // Day 1
        {
            dayOffset: 1,
            sessions: [
                { hour: 9, minute: 20, durationSeconds: 1500, breakStatus: "completed", feedback: "neutral" },
                { hour: 14, minute: 10, durationSeconds: 1200, breakStatus: "completed" },
                { hour: 17, minute: 5, durationSeconds: 750, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 2
        {
            dayOffset: 2,
            sessions: [
                { hour: 10, minute: 0, durationSeconds: 1800, breakStatus: "completed", feedback: "great" },
                { hour: 15, minute: 30, durationSeconds: 1050, breakStatus: "completed" }
            ],
            manualBreaks: [
                { hour: 18, minute: 20, feedback: "good" }
            ]
        },
        // Day 3: Rest day (0 completed sessions)
        { dayOffset: 3, sessions: [], manualBreaks: [] },
        // Day 4
        {
            dayOffset: 4,
            sessions: [
                { hour: 9, minute: 45, durationSeconds: 1200, breakStatus: "completed", feedback: "tired" },
                { hour: 13, minute: 20, durationSeconds: 1350, breakStatus: "completed" },
                { hour: 19, minute: 10, durationSeconds: 600, breakStatus: "completed", feedback: "neutral" }
            ],
            manualBreaks: []
        },
        // Day 5
        {
            dayOffset: 5,
            sessions: [
                { hour: 10, minute: 15, durationSeconds: 1500, breakStatus: "completed" },
                { hour: 16, minute: 0, durationSeconds: 900, breakStatus: "completed", feedback: "good" }
            ],
            manualBreaks: [
                { hour: 12, minute: 30, feedback: "good" }
            ]
        },
        // Day 6
        {
            dayOffset: 6,
            sessions: [
                { hour: 9, minute: 10, durationSeconds: 2700, breakStatus: "completed", feedback: "great" },
                { hour: 15, minute: 40, durationSeconds: 1200, breakStatus: "skipped" }
            ],
            manualBreaks: []
        },
        // Day 7: Rest day
        { dayOffset: 7, sessions: [], manualBreaks: [] },
        // Day 8
        {
            dayOffset: 8,
            sessions: [
                { hour: 10, minute: 5, durationSeconds: 1200, breakStatus: "completed", feedback: "good" },
                { hour: 14, minute: 30, durationSeconds: 1500, breakStatus: "completed" },
                { hour: 19, minute: 50, durationSeconds: 1050, breakStatus: "completed", feedback: "neutral" }
            ],
            manualBreaks: []
        },
        // Day 9
        {
            dayOffset: 9,
            sessions: [
                { hour: 11, minute: 0, durationSeconds: 1800, breakStatus: "completed" },
                { hour: 17, minute: 25, durationSeconds: 1200, breakStatus: "completed", feedback: "tired" }
            ],
            manualBreaks: [
                { hour: 14, minute: 50, feedback: "great" }
            ]
        },
        // Day 10: 1 session, completed break without feedback
        {
            dayOffset: 10,
            sessions: [
                { hour: 15, minute: 15, durationSeconds: 900, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 11: Rest day
        { dayOffset: 11, sessions: [], manualBreaks: [] },
        // Day 12
        {
            dayOffset: 12,
            sessions: [
                { hour: 9, minute: 35, durationSeconds: 1500, breakStatus: "completed", feedback: "good" },
                { hour: 16, minute: 15, durationSeconds: 1350, breakStatus: "completed" }
            ],
            manualBreaks: [
                { hour: 13, minute: 5, feedback: "neutral" }
            ]
        },
        // Day 13: 1 session, skipped break
        {
            dayOffset: 13,
            sessions: [
                { hour: 18, minute: 40, durationSeconds: 750, breakStatus: "skipped" }
            ],
            manualBreaks: []
        },
        // Day 14
        {
            dayOffset: 14,
            sessions: [
                { hour: 9, minute: 0, durationSeconds: 1200, breakStatus: "completed", feedback: "great" },
                { hour: 11, minute: 45, durationSeconds: 1500, breakStatus: "completed" },
                { hour: 15, minute: 10, durationSeconds: 900, breakStatus: "completed", feedback: "good" },
                { hour: 18, minute: 30, durationSeconds: 1200, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 15: Rest day
        { dayOffset: 15, sessions: [], manualBreaks: [] },
        // Day 16
        {
            dayOffset: 16,
            sessions: [
                { hour: 10, minute: 20, durationSeconds: 1200, breakStatus: "completed" },
                { hour: 14, minute: 55, durationSeconds: 600, breakStatus: "completed" }
            ],
            manualBreaks: [
                { hour: 17, minute: 10, feedback: "good" }
            ]
        },
        // Day 17: 1 session, skipped break
        {
            dayOffset: 17,
            sessions: [
                { hour: 11, minute: 30, durationSeconds: 1050, breakStatus: "skipped" }
            ],
            manualBreaks: []
        },
        // Day 18
        {
            dayOffset: 18,
            sessions: [
                { hour: 9, minute: 50, durationSeconds: 1800, breakStatus: "completed", feedback: "tired" },
                { hour: 14, minute: 20, durationSeconds: 1200, breakStatus: "completed", feedback: "neutral" },
                { hour: 20, minute: 10, durationSeconds: 300, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 19: 1 session, completed break without feedback
        {
            dayOffset: 19,
            sessions: [
                { hour: 16, minute: 45, durationSeconds: 1500, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 20 (boundary of 21-day feedback window)
        {
            dayOffset: 20,
            sessions: [
                { hour: 10, minute: 30, durationSeconds: 1200, breakStatus: "completed", feedback: "great" },
                { hour: 15, minute: 0, durationSeconds: 1500, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Days 21..29: Progress History only (outside 21-day feedback window)
        {
            dayOffset: 21,
            sessions: [
                { hour: 9, minute: 40, durationSeconds: 1500, breakStatus: "completed" },
                { hour: 14, minute: 15, durationSeconds: 1200, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        {
            dayOffset: 22,
            sessions: [
                { hour: 10, minute: 0, durationSeconds: 1800, breakStatus: "completed" },
                { hour: 13, minute: 45, durationSeconds: 900, breakStatus: "completed" },
                { hour: 17, minute: 30, durationSeconds: 1200, breakStatus: "skipped" }
            ],
            manualBreaks: []
        },
        {
            dayOffset: 23,
            sessions: [
                { hour: 11, minute: 20, durationSeconds: 600, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        // Day 24: Rest day
        { dayOffset: 24, sessions: [], manualBreaks: [] },
        {
            dayOffset: 25,
            sessions: [
                { hour: 9, minute: 15, durationSeconds: 2700, breakStatus: "completed" },
                { hour: 16, minute: 5, durationSeconds: 1050, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        {
            dayOffset: 26,
            sessions: [
                { hour: 19, minute: 10, durationSeconds: 120, breakStatus: "completed" }
            ],
            manualBreaks: []
        },
        {
            dayOffset: 27,
            sessions: [
                { hour: 10, minute: 25, durationSeconds: 1500, breakStatus: "completed" },
                { hour: 14, minute: 40, durationSeconds: 1350, breakStatus: "completed" },
                { hour: 18, minute: 15, durationSeconds: 900, breakStatus: "skipped" }
            ],
            manualBreaks: []
        },
        // Day 28: Rest day
        { dayOffset: 28, sessions: [], manualBreaks: [] },
        {
            dayOffset: 29,
            sessions: [
                { hour: 9, minute: 50, durationSeconds: 1800, breakStatus: "completed" },
                { hour: 15, minute: 20, durationSeconds: 1200, breakStatus: "completed" }
            ],
            manualBreaks: []
        }
    ];
}

function buildTodayEventTimestamps(referenceDate, eventCount) {
    const midnight = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate(),
        0,
        0,
        0,
        0
    );
    const midnightMs = midnight.getTime();
    const nowMs = referenceDate.getTime();
    const safeCeilingMs = Math.max(midnightMs + 1000, nowMs - 45000);
    const elapsedMinutes = Math.floor((safeCeilingMs - midnightMs) / 60000);

    const timestamps = [];
    if (elapsedMinutes >= 210 && eventCount === 3) {
        const offsetsMin = [185, 95, 30];
        offsetsMin.forEach((minsAgo) => {
            timestamps.push(new Date(safeCeilingMs - minsAgo * 60000));
        });
        return timestamps;
    }

    for (let i = 0; i < eventCount; i += 1) {
        const fraction = (i + 1) / (eventCount + 1);
        const eventMs = Math.round(
            midnightMs + (safeCeilingMs - midnightMs) * fraction
        );
        timestamps.push(new Date(eventMs));
    }

    return timestamps;
}

function generateSampleDemoData(referenceDate = new Date()) {
    const safeRef =
        referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
            ? referenceDate
            : new Date();

    const templates = getSampleDayTemplates();
    const sampleProgressHistory = {};
    const sampleBreakRecords = [];
    const sampleFeelingHistory = [];

    let breakSeq = 0;
    let feedbackSeq = 0;

    templates.forEach((template) => {
        const dayDate = new Date(
            safeRef.getFullYear(),
            safeRef.getMonth(),
            safeRef.getDate() - template.dayOffset,
            0,
            0,
            0,
            0
        );
        const dateKey = getLocalDateKey(dayDate);

        const dayRecord = {
            sessions: 0,
            breaks: 0,
            automaticBreaks: 0,
            manualBreaks: 0,
            eligibleAutomaticOpportunities: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0,
            focusHealth: 0,
            hourly: {},
            focusSessions: [],
            feelingHistory: [],
            isSampleData: true,
            dataTag: DEMO_DATA_TAG
        };

        const ensureSampleHour = (hourKey) => {
            if (!dayRecord.hourly[hourKey]) {
                dayRecord.hourly[hourKey] = {
                    sessions: 0,
                    breaks: 0,
                    focusSeconds: 0,
                    focusMinutes: 0,
                    adherence: 0,
                    isSampleData: true,
                    dataTag: DEMO_DATA_TAG
                };
            }
            return dayRecord.hourly[hourKey];
        };

        const todayTimestamps =
            template.dayOffset === 0
                ? buildTodayEventTimestamps(
                      safeRef,
                      template.sessions.length + template.manualBreaks.length
                  )
                : null;
        let todayEventIdx = 0;

        const resolveEventDate = (hour, minute) => {
            if (todayTimestamps && todayTimestamps[todayEventIdx]) {
                const ts = todayTimestamps[todayEventIdx];
                todayEventIdx += 1;
                return ts;
            }
            return new Date(
                dayDate.getFullYear(),
                dayDate.getMonth(),
                dayDate.getDate(),
                hour,
                minute,
                0,
                0
            );
        };

        const dayBreakRecords = [];

        // 1. Completed focus sessions & their associated automatic break opportunities
        template.sessions.forEach((sessionSpec) => {
            const completedAt = resolveEventDate(
                sessionSpec.hour,
                sessionSpec.minute
            );
            const hourKey = getLocalHourKey(completedAt);
            const durationSeconds = Math.max(
                1,
                Math.round(Number(sessionSpec.durationSeconds) || 0)
            );

            dayRecord.focusSessions.push({
                completedAt: completedAt.toISOString(),
                date: dateKey,
                hourKey,
                localTime: completedAt.toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit"
                }),
                durationSeconds,
                durationMinutes: secondsToMinutes(durationSeconds),
                isSampleData: true,
                dataTag: DEMO_DATA_TAG
            });

            const hourRec = ensureSampleHour(hourKey);
            hourRec.sessions += 1;
            hourRec.focusSeconds += durationSeconds;

            breakSeq += 1;
            const breakId = `DEMO-BRK-${String(breakSeq).padStart(3, "0")}`;
            const breakStatus =
                sessionSpec.breakStatus === "skipped" ? "skipped" : "completed";
            const breakCreatedAt = new Date(completedAt.getTime() + 1000);
            const breakResolvedAt = new Date(completedAt.getTime() + 21000);

            let linkedFeedbackId = null;

            if (
                breakStatus === "completed" &&
                sessionSpec.feedback &&
                FEEDBACK_META[normalizeFeelingKey(sessionSpec.feedback)] &&
                template.dayOffset < FEEDBACK_HISTORY_WINDOW_DAYS
            ) {
                feedbackSeq += 1;
                linkedFeedbackId = `DEMO-FB-${String(feedbackSeq).padStart(3, "0")}`;
                const feelingKey = normalizeFeelingKey(sessionSpec.feedback);
                const feelingMeta = FEEDBACK_META[feelingKey];
                const feedbackDate = new Date(breakResolvedAt.getTime() + 10000);

                const feedbackEntry = {
                    feedbackId: linkedFeedbackId,
                    feedbackNumber: null,
                    breakId,
                    breakNumber: null,
                    breakType: "Automatic",
                    date: getLocalDateKey(feedbackDate),
                    time: feedbackDate.toLocaleTimeString("en-US", {
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit"
                    }),
                    timestamp: feedbackDate.toISOString(),
                    feeling: feelingKey,
                    feelingLabel: feelingMeta.label,
                    isSampleData: true,
                    dataTag: DEMO_DATA_TAG
                };

                sampleFeelingHistory.push(feedbackEntry);
                dayRecord.feelingHistory.push(feedbackEntry);
            }

            const breakRecord = {
                id: breakId,
                breakNumber: null,
                type: "automatic",
                status: breakStatus,
                extended: false,
                extensionsCount: 0,
                feedbackId: linkedFeedbackId,
                createdAt: breakCreatedAt.toISOString(),
                resolvedAt: breakResolvedAt.toISOString(),
                date: dateKey,
                legacy: false,
                isSampleData: true,
                dataTag: DEMO_DATA_TAG
            };

            sampleBreakRecords.push(breakRecord);
            dayBreakRecords.push(breakRecord);

            if (breakStatus === "completed") {
                const breakHourRec = ensureSampleHour(
                    getLocalHourKey(breakResolvedAt)
                );
                breakHourRec.breaks += 1;
            }
        });

        // 2. Manual breaks (never count as completed focus sessions or focus time)
        template.manualBreaks.forEach((manualSpec) => {
            const breakStartedAt = resolveEventDate(
                manualSpec.hour,
                manualSpec.minute
            );
            const breakResolvedAt = new Date(breakStartedAt.getTime() + 20000);

            breakSeq += 1;
            const breakId = `DEMO-BRK-${String(breakSeq).padStart(3, "0")}`;
            let linkedFeedbackId = null;

            if (
                manualSpec.feedback &&
                FEEDBACK_META[normalizeFeelingKey(manualSpec.feedback)] &&
                template.dayOffset < FEEDBACK_HISTORY_WINDOW_DAYS
            ) {
                feedbackSeq += 1;
                linkedFeedbackId = `DEMO-FB-${String(feedbackSeq).padStart(3, "0")}`;
                const feelingKey = normalizeFeelingKey(manualSpec.feedback);
                const feelingMeta = FEEDBACK_META[feelingKey];
                const feedbackDate = new Date(breakResolvedAt.getTime() + 10000);

                const feedbackEntry = {
                    feedbackId: linkedFeedbackId,
                    feedbackNumber: null,
                    breakId,
                    breakNumber: null,
                    breakType: "Manual",
                    date: getLocalDateKey(feedbackDate),
                    time: feedbackDate.toLocaleTimeString("en-US", {
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit"
                    }),
                    timestamp: feedbackDate.toISOString(),
                    feeling: feelingKey,
                    feelingLabel: feelingMeta.label,
                    isSampleData: true,
                    dataTag: DEMO_DATA_TAG
                };

                sampleFeelingHistory.push(feedbackEntry);
                dayRecord.feelingHistory.push(feedbackEntry);
            }

            const breakRecord = {
                id: breakId,
                breakNumber: null,
                type: "manual",
                status: "completed",
                extended: false,
                extensionsCount: 0,
                feedbackId: linkedFeedbackId,
                createdAt: breakStartedAt.toISOString(),
                resolvedAt: breakResolvedAt.toISOString(),
                date: dateKey,
                legacy: false,
                isSampleData: true,
                dataTag: DEMO_DATA_TAG
            };

            sampleBreakRecords.push(breakRecord);
            dayBreakRecords.push(breakRecord);

            const breakHourRec = ensureSampleHour(
                getLocalHourKey(breakResolvedAt)
            );
            breakHourRec.breaks += 1;
        });

        // 3. Derive all daily and hourly totals directly from stored session & break records
        dayRecord.sessions = dayRecord.focusSessions.length;
        dayRecord.focusSeconds = dayRecord.focusSessions.reduce(
            (sum, s) => sum + (Number(s.durationSeconds) || 0),
            0
        );
        dayRecord.focusMinutes = secondsToMinutes(dayRecord.focusSeconds);

        const completedAuto = dayBreakRecords.filter(
            (r) => r.type === "automatic" && r.status === "completed"
        ).length;
        const skippedAuto = dayBreakRecords.filter(
            (r) => r.type === "automatic" && r.status === "skipped"
        ).length;
        const completedManual = dayBreakRecords.filter(
            (r) => r.type === "manual" && r.status === "completed"
        ).length;

        dayRecord.automaticBreaks = completedAuto;
        dayRecord.manualBreaks = completedManual;
        dayRecord.breaks = completedAuto + completedManual;
        dayRecord.eligibleAutomaticOpportunities = completedAuto + skippedAuto;
        dayRecord.adherence =
            dayRecord.eligibleAutomaticOpportunities > 0
                ? Math.min(
                      100,
                      Math.round(
                          (completedAuto /
                              dayRecord.eligibleAutomaticOpportunities) *
                              100
                      )
                  )
                : 0;

        Object.values(dayRecord.hourly).forEach((hourRec) => {
            hourRec.focusMinutes = secondsToMinutes(hourRec.focusSeconds);
            hourRec.adherence =
                hourRec.sessions > 0
                    ? Math.min(
                          100,
                          Math.round((hourRec.breaks / hourRec.sessions) * 100)
                      )
                    : 0;
        });

        sampleProgressHistory[dateKey] = dayRecord;
    });

    return {
        version: 1,
        isSampleData: true,
        dataTag: DEMO_DATA_TAG,
        loadedAt: safeRef.toISOString(),
        progressHistory: sampleProgressHistory,
        breakRecords: sampleBreakRecords,
        feelingHistory: sampleFeelingHistory
    };
}


/* ---------------------------------------------------------
   Focus duration conversion & local date/time helpers
   --------------------------------------------------------- */

function secondsToMinutes(seconds) {
    const safeSeconds = Math.max(0, Number(seconds) || 0);
    if (safeSeconds === 0) return 0;
    return Number((safeSeconds / 60).toFixed(2));
}

function formatFocusMinutes(minutes) {
    const safeMinutes = Math.max(0, Number(minutes) || 0);
    if (safeMinutes === 0) return "0";
    return String(Number(safeMinutes.toFixed(2)));
}

function getHourlyTotalFocusSeconds(dayRecord) {
    if (!dayRecord || !dayRecord.hourly || typeof dayRecord.hourly !== "object") {
        return 0;
    }

    return Object.values(dayRecord.hourly).reduce((sum, hourRec) => {
        if (!hourRec || typeof hourRec !== "object") return sum;

        const sec = Number(hourRec.focusSeconds);
        if (Number.isFinite(sec) && sec > 0) {
            return sum + sec;
        }

        const mins = Number(hourRec.focusMinutes);
        if (Number.isFinite(mins) && mins > 0) {
            return sum + mins * 60;
        }

        return sum;
    }, 0);
}

function getRecordFocusMinutes(record) {
    if (!record || typeof record !== "object") return 0;

    const focusSeconds = Number(record.focusSeconds);
    if (Number.isFinite(focusSeconds) && focusSeconds > 0) {
        return secondsToMinutes(focusSeconds);
    }

    const hourlySeconds = getHourlyTotalFocusSeconds(record);
    if (hourlySeconds > 0) {
        return secondsToMinutes(hourlySeconds);
    }

    const focusMinutes = Number(record.focusMinutes);
    if (Number.isFinite(focusMinutes) && focusMinutes > 0) {
        return Number(focusMinutes.toFixed(2));
    }

    return 0;
}

function getRecordFocusSeconds(record) {
    if (!record || typeof record !== "object") return 0;

    const focusSeconds = Number(record.focusSeconds);
    if (Number.isFinite(focusSeconds) && focusSeconds > 0) {
        return Math.round(focusSeconds);
    }

    const hourlySeconds = getHourlyTotalFocusSeconds(record);
    if (hourlySeconds > 0) {
        return Math.round(hourlySeconds);
    }

    const focusMinutes = Number(record.focusMinutes);
    if (Number.isFinite(focusMinutes) && focusMinutes > 0) {
        return Math.round(focusMinutes * 60);
    }

    return 0;
}

function getLocalDateKey(dateObj = new Date()) {
    const safeDate =
        dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
            ? dateObj
            : new Date();

    const year = safeDate.getFullYear();
    const month = String(safeDate.getMonth() + 1).padStart(2, "0");
    const day = String(safeDate.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function getLocalHourKey(dateObj = new Date()) {
    const safeDate =
        dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
            ? dateObj
            : new Date();

    return String(safeDate.getHours()).padStart(2, "0");
}


/* ---------------------------------------------------------
   Get today's date as YYYY-MM-DD (local timezone)
   --------------------------------------------------------- */

function getTodayKey() {
    return getLocalDateKey(new Date());
}


/* ---------------------------------------------------------
   Get current hour key as HH (00 - 23, local timezone)
   --------------------------------------------------------- */

function getCurrentHourKey() {
    return getLocalHourKey(new Date());
}


/* ---------------------------------------------------------
   Get or create a day's history record by local YYYY-MM-DD key
   --------------------------------------------------------- */

function getHistoryForDateKey(dateKey) {
    const key =
        typeof dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateKey.trim())
            ? dateKey.trim()
            : getTodayKey();

    if (!progressHistory[key]) {
        progressHistory[key] = {
            sessions: 0,
            breaks: 0,
            automaticBreaks: 0,
            manualBreaks: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0,
            focusHealth: 0,
            hourly: {},
            focusSessions: [],
            feelingHistory: []
        };
    }

    if (
        !progressHistory[key].hourly ||
        typeof progressHistory[key].hourly !== "object"
    ) {
        progressHistory[key].hourly = {};
    }

    if (!Array.isArray(progressHistory[key].focusSessions)) {
        progressHistory[key].focusSessions = [];
    }

    if (!Array.isArray(progressHistory[key].feelingHistory)) {
        progressHistory[key].feelingHistory = [];
    }

    return progressHistory[key];
}


/* ---------------------------------------------------------
   Get or create today's history record
   --------------------------------------------------------- */

function getTodayHistory() {
    return getHistoryForDateKey(getTodayKey());
}


/* ---------------------------------------------------------
   Get or create an hourly record for a given day
   --------------------------------------------------------- */

function getHourRecord(dayHistory, hourKey) {
    if (!dayHistory.hourly[hourKey]) {
        dayHistory.hourly[hourKey] = {
            sessions: 0,
            breaks: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0
        };
    }

    return dayHistory.hourly[hourKey];
}


/* ---------------------------------------------------------
   Save history permanently
   --------------------------------------------------------- */

function saveProgressHistory() {
    try {
        localStorage.setItem(
            HISTORY_KEY,
            JSON.stringify(progressHistory)
        );
    } catch (error) {
        // Storage can be unavailable in some browser modes.
    }
}


/* ---------------------------------------------------------
   Record incremental hourly activity at the event's local time
   --------------------------------------------------------- */

function recordHourlyActivity(deltas = {}) {
    const parsedTimestamp = deltas.timestamp
        ? new Date(deltas.timestamp)
        : new Date();
    const eventDate = !Number.isNaN(parsedTimestamp.getTime())
        ? parsedTimestamp
        : new Date();

    const dateKey = getLocalDateKey(eventDate);
    const hourKey = getLocalHourKey(eventDate);
    const dayHistory = getHistoryForDateKey(dateKey);
    const hourRecord = getHourRecord(dayHistory, hourKey);

    const sessionsDelta = Number(deltas.sessionsDelta) || 0;
    const breaksDelta = Number(deltas.breaksDelta) || 0;
    const focusSecondsDelta = Number(deltas.focusSecondsDelta) || 0;

    hourRecord.sessions = Math.max(
        0,
        (Number(hourRecord.sessions) || 0) + sessionsDelta
    );
    hourRecord.breaks = Math.max(
        0,
        (Number(hourRecord.breaks) || 0) + breaksDelta
    );
    hourRecord.focusSeconds = Math.max(
        0,
        (Number(hourRecord.focusSeconds) || 0) + focusSecondsDelta
    );
    hourRecord.focusMinutes = secondsToMinutes(hourRecord.focusSeconds);

    if (hourRecord.sessions > 0) {
        hourRecord.adherence = Math.min(
            100,
            Math.round((hourRecord.breaks / hourRecord.sessions) * 100)
        );
    } else {
        hourRecord.adherence = 0;
    }

    if (focusSecondsDelta !== 0) {
        const baselineDaySeconds =
            Number.isFinite(Number(dayHistory.focusSeconds)) &&
            Number(dayHistory.focusSeconds) > 0
                ? Number(dayHistory.focusSeconds)
                : Math.max(
                    0,
                    getHourlyTotalFocusSeconds(dayHistory) - focusSecondsDelta,
                    Math.round((Number(dayHistory.focusMinutes) || 0) * 60)
                );

        dayHistory.focusSeconds = Math.max(
            0,
            baselineDaySeconds + focusSecondsDelta,
            getHourlyTotalFocusSeconds(dayHistory)
        );
        dayHistory.focusMinutes = secondsToMinutes(dayHistory.focusSeconds);
    }

    if (sessionsDelta > 0 && focusSecondsDelta > 0) {
        dayHistory.focusSessions.push({
            completedAt: eventDate.toISOString(),
            date: dateKey,
            hourKey,
            localTime: eventDate.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit"
            }),
            durationSeconds: focusSecondsDelta,
            durationMinutes: secondsToMinutes(focusSecondsDelta)
        });
    }

    saveProgressHistory();
}


/* ---------------------------------------------------------
   Record break feedback into today's history
   --------------------------------------------------------- */

function recordBreakFeedback(feedbackRecord) {
    if (
        !feedbackRecord ||
        typeof feedbackRecord !== "object" ||
        isLegacyTestEntry(feedbackRecord)
    ) {
        return;
    }

    const incomingBreakId =
        typeof feedbackRecord.breakId === "string" &&
        feedbackRecord.breakId.trim() !== ""
            ? feedbackRecord.breakId.trim()
            : null;
    const incomingBreakNumber =
        Number.isFinite(Number(feedbackRecord.breakNumber)) &&
        Number(feedbackRecord.breakNumber) > 0
            ? Math.floor(Number(feedbackRecord.breakNumber))
            : null;
    const incomingFeedbackId =
        typeof feedbackRecord.feedbackId === "string" &&
        feedbackRecord.feedbackId.trim() !== ""
            ? feedbackRecord.feedbackId.trim()
            : null;

    // Prevent duplicate feedback entries for the same break across all stored days.
    const alreadyRecorded = Object.values(progressHistory).some((dayData) => {
        if (!dayData || !Array.isArray(dayData.feelingHistory)) {
            return false;
        }
        return dayData.feelingHistory.some(
            (entry) =>
                entry &&
                ((incomingBreakId && entry.breakId === incomingBreakId) ||
                    (incomingBreakNumber !== null &&
                        Number(entry.breakNumber) === incomingBreakNumber) ||
                    (incomingFeedbackId &&
                        entry.feedbackId === incomingFeedbackId) ||
                    (feedbackRecord.timestamp &&
                        entry.timestamp === feedbackRecord.timestamp))
        );
    });

    if (alreadyRecorded) {
        return;
    }

    const todayHistory = getTodayHistory();
    todayHistory.feelingHistory.push({ ...feedbackRecord });
    saveProgressHistory();
    enforceFeedbackHistoryLimit(MAX_FEEDBACK_HISTORY_ENTRIES);
}

window.recordBreakFeedback = recordBreakFeedback;


/* ---------------------------------------------------------
   Update today's history
   --------------------------------------------------------- */

function updateTodayHistory(statsData) {
    const todayHistory = getTodayHistory();
    let source = statsData;

    if (!source || typeof source !== "object") {
        try {
            const saved = localStorage.getItem("focusguardData");
            if (saved) {
                source = JSON.parse(saved);
            }
        } catch (error) {
            source = null;
        }
    }

    if (source && typeof source === "object") {
        if (source.sessionsCompleted !== undefined) {
            todayHistory.sessions = Number(source.sessionsCompleted) || 0;
        }

        if (source.breaksCompleted !== undefined) {
            todayHistory.breaks = Number(source.breaksCompleted) || 0;
        }

        if (source.automaticBreaksCompleted !== undefined) {
            todayHistory.automaticBreaks =
                Number(source.automaticBreaksCompleted) || 0;
        }

        if (source.manualBreaksCompleted !== undefined) {
            todayHistory.manualBreaks =
                Number(source.manualBreaksCompleted) || 0;
        }

        const hourlyFocusSeconds = getHourlyTotalFocusSeconds(todayHistory);
        const existingDaySeconds =
            Number.isFinite(Number(todayHistory.focusSeconds)) &&
            Number(todayHistory.focusSeconds) > 0
                ? Number(todayHistory.focusSeconds)
                : 0;
        const todayKey = getTodayKey();
        const hasOtherHistoricalDays = Object.keys(progressHistory).some(
            (key) => key !== todayKey && !isLegacyTestEntry(progressHistory[key])
        );

        if (hourlyFocusSeconds > 0 || existingDaySeconds > 0) {
            todayHistory.focusSeconds = Math.max(
                existingDaySeconds,
                hourlyFocusSeconds
            );
            todayHistory.focusMinutes = secondsToMinutes(
                todayHistory.focusSeconds
            );
        } else if (
            source.totalFocusSeconds !== undefined &&
            !hasOtherHistoricalDays
        ) {
            const safeSeconds = Math.max(
                0,
                Number(source.totalFocusSeconds) || 0
            );
            todayHistory.focusSeconds = safeSeconds;
            todayHistory.focusMinutes = secondsToMinutes(safeSeconds);
        } else if (
            Number.isFinite(Number(todayHistory.focusMinutes)) &&
            Number(todayHistory.focusMinutes) > 0
        ) {
            todayHistory.focusMinutes = Number(
                Number(todayHistory.focusMinutes).toFixed(2)
            );
        }

        if (source.eligibleAutomaticOpportunities !== undefined) {
            todayHistory.eligibleAutomaticOpportunities =
                Math.max(0, Number(source.eligibleAutomaticOpportunities) || 0);
        }

        if (source.focusHealth !== undefined) {
            todayHistory.focusHealth = Number(source.focusHealth) || 0;
        }
    }

    const automaticBreaks =
        todayHistory.automaticBreaks !== undefined
            ? Number(todayHistory.automaticBreaks) || 0
            : Number(todayHistory.breaks) || 0;

    if (source && typeof source === "object" && source.automaticAdherence !== undefined) {
        todayHistory.adherence = Math.min(
            100,
            Math.max(0, Math.round(Number(source.automaticAdherence) || 0))
        );
    } else if (
        todayHistory.eligibleAutomaticOpportunities !== undefined &&
        todayHistory.eligibleAutomaticOpportunities > 0
    ) {
        todayHistory.adherence = Math.min(
            100,
            Math.round(
                (automaticBreaks / todayHistory.eligibleAutomaticOpportunities) * 100
            )
        );
    } else if (todayHistory.sessions > 0) {
        todayHistory.adherence = Math.min(
            100,
            Math.round((automaticBreaks / todayHistory.sessions) * 100)
        );
    } else {
        todayHistory.adherence = 0;
    }

    saveProgressHistory();
}


/* ---------------------------------------------------------
   Get selected history range (daily)
   --------------------------------------------------------- */

function getHourFocusSeconds(hourRec) {
    if (!hourRec || typeof hourRec !== "object") return 0;

    const sec = Number(hourRec.focusSeconds);
    if (Number.isFinite(sec) && sec > 0) {
        return Math.round(sec);
    }

    const mins = Number(hourRec.focusMinutes);
    if (Number.isFinite(mins) && mins > 0) {
        return Math.round(mins * 60);
    }

    return 0;
}

function mergeHourlyMaps(genuineHourly, demoHourly) {
    const merged = {};
    const hourKeys = new Set([
        ...Object.keys(genuineHourly && typeof genuineHourly === "object" ? genuineHourly : {}),
        ...Object.keys(demoHourly && typeof demoHourly === "object" ? demoHourly : {})
    ]);

    hourKeys.forEach((hourKey) => {
        const gHour = genuineHourly && genuineHourly[hourKey] ? genuineHourly[hourKey] : null;
        const dHour = demoHourly && demoHourly[hourKey] ? demoHourly[hourKey] : null;

        const sessions = (Number(gHour?.sessions) || 0) + (Number(dHour?.sessions) || 0);
        const breaks = (Number(gHour?.breaks) || 0) + (Number(dHour?.breaks) || 0);
        const focusSeconds = getHourFocusSeconds(gHour) + getHourFocusSeconds(dHour);
        const focusMinutes = secondsToMinutes(focusSeconds);
        const adherence =
            sessions > 0
                ? Math.min(100, Math.round((breaks / sessions) * 100))
                : 0;

        merged[hourKey] = {
            sessions,
            breaks,
            focusSeconds,
            focusMinutes,
            adherence
        };
    });

    return merged;
}

function mergeDayHistoryRecords(genuineRecord, demoRecord) {
    if (!genuineRecord && !demoRecord) {
        return {
            sessions: 0,
            breaks: 0,
            automaticBreaks: 0,
            manualBreaks: 0,
            eligibleAutomaticOpportunities: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0,
            hourly: {},
            focusSessions: []
        };
    }

    if (!demoRecord) {
        return genuineRecord;
    }

    if (!genuineRecord) {
        return demoRecord;
    }

    const sessions =
        (Number(genuineRecord.sessions) || 0) +
        (Number(demoRecord.sessions) || 0);
    const breaks =
        (Number(genuineRecord.breaks) || 0) +
        (Number(demoRecord.breaks) || 0);
    const genuineAuto =
        genuineRecord.automaticBreaks !== undefined
            ? Number(genuineRecord.automaticBreaks) || 0
            : Number(genuineRecord.breaks) || 0;
    const demoAuto =
        demoRecord.automaticBreaks !== undefined
            ? Number(demoRecord.automaticBreaks) || 0
            : Number(demoRecord.breaks) || 0;
    const automaticBreaks = genuineAuto + demoAuto;
    const manualBreaks =
        (Number(genuineRecord.manualBreaks) || 0) +
        (Number(demoRecord.manualBreaks) || 0);
    const eligibleAutomaticOpportunities =
        (Number(genuineRecord.eligibleAutomaticOpportunities) || 0) +
        (Number(demoRecord.eligibleAutomaticOpportunities) || 0);
    const focusSeconds =
        getRecordFocusSeconds(genuineRecord) + getRecordFocusSeconds(demoRecord);
    const focusMinutes = secondsToMinutes(focusSeconds);

    let adherence = 0;
    if (eligibleAutomaticOpportunities > 0) {
        adherence = Math.min(
            100,
            Math.round((automaticBreaks / eligibleAutomaticOpportunities) * 100)
        );
    } else if (sessions > 0) {
        adherence = Math.min(100, Math.round((automaticBreaks / sessions) * 100));
    }

    return {
        sessions,
        breaks,
        automaticBreaks,
        manualBreaks,
        eligibleAutomaticOpportunities,
        focusSeconds,
        focusMinutes,
        adherence,
        hourly: mergeHourlyMaps(genuineRecord.hourly, demoRecord.hourly),
        focusSessions: [
            ...(Array.isArray(genuineRecord.focusSessions)
                ? genuineRecord.focusSessions
                : []),
            ...(Array.isArray(demoRecord.focusSessions)
                ? demoRecord.focusSessions
                : [])
        ],
        hasSampleData: true
    };
}

function getMergedDayRecord(dateKey) {
    const genuine =
        progressHistory[dateKey] && !isLegacyTestEntry(progressHistory[dateKey])
            ? progressHistory[dateKey]
            : null;
    const demo =
        isSampleDataLoaded() && demoData.progressHistory[dateKey]
            ? demoData.progressHistory[dateKey]
            : null;

    return mergeDayHistoryRecords(genuine, demo);
}

function getHistoryDays(range, referenceDate = new Date()) {
    const dateKeySet = new Set();

    Object.entries(progressHistory).forEach(([dateKey, data]) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && !isLegacyTestEntry(data)) {
            dateKeySet.add(dateKey);
        }
    });

    if (isSampleDataLoaded()) {
        Object.keys(demoData.progressHistory).forEach((dateKey) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
                dateKeySet.add(dateKey);
            }
        });
    }

    const entries = Array.from(dateKeySet)
        .sort((a, b) => a.localeCompare(b))
        .map((dateKey) => [dateKey, getMergedDayRecord(dateKey)]);

    if (range === "all") {
        return entries;
    }

    const safeDays = Math.max(1, Math.floor(Number(range) || 7));
    const endDate = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate()
    );
    const startDate = new Date(endDate);
    startDate.setDate(endDate.getDate() - (safeDays - 1));

    const startKey = getLocalDateKey(startDate);
    const endKey = getLocalDateKey(endDate);

    return entries.filter(
        ([dateKey]) => dateKey >= startKey && dateKey <= endKey
    );
}


/* ---------------------------------------------------------
   Get today's 24-hour entries for hourly chart & table
   --------------------------------------------------------- */

function getTodayHourlyChartEntries() {
    const todayHistory = getMergedDayRecord(getTodayKey());
    const entries = [];

    for (let h = 0; h < 24; h += 1) {
        const key = String(h).padStart(2, "0");
        const record = (todayHistory.hourly && todayHistory.hourly[key]) || {
            sessions: 0,
            breaks: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0
        };
        entries.push([key, record]);
    }

    return entries;
}

function getTodayHourlyTableEntries() {
    const todayHistory = getMergedDayRecord(getTodayKey());
    const currentHour = getCurrentHourKey();
    const activeKeys = Object.keys(todayHistory.hourly || {}).filter((key) => {
        const rec = todayHistory.hourly[key];
        return (
            rec &&
            ((Number(rec.sessions) || 0) > 0 ||
                (Number(rec.breaks) || 0) > 0 ||
                (Number(rec.focusSeconds) || 0) > 0 ||
                (Number(rec.focusMinutes) || 0) > 0)
        );
    });

    if (!activeKeys.includes(currentHour)) {
        activeKeys.push(currentHour);
    }

    activeKeys.sort((a, b) => b.localeCompare(a));

    return activeKeys.map((key) => [
        key,
        (todayHistory.hourly && todayHistory.hourly[key]) || {
            sessions: 0,
            breaks: 0,
            focusSeconds: 0,
            focusMinutes: 0,
            adherence: 0
        }
    ]);
}


/* ---------------------------------------------------------
   Format date / hour for display
   --------------------------------------------------------- */

function formatHistoryDate(dateString) {
    if (!dateString) return "—";

    const date = new Date(dateString + "T00:00:00");
    if (Number.isNaN(date.getTime())) {
        return dateString;
    }

    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric"
    });
}

function formatHistoryHour(hourKey) {
    const hourNum = Number(hourKey);
    const period = hourNum >= 12 ? "PM" : "AM";
    const displayHour = hourNum % 12 === 0 ? 12 : hourNum % 12;
    return `${displayHour} ${period}`;
}


/* ---------------------------------------------------------
   Create / update progress graph
   --------------------------------------------------------- */

function updateProgressChart(range = currentHistoryRange) {
    const canvas =
        document.getElementById("progress-chart");

    if (!canvas) {
        return;
    }

    if (typeof window.Chart === "undefined") {
        console.warn(
            "Chart.js is not loaded. Add Chart.js before script.js."
        );
        return;
    }

    const isHourly = historyView === "hourly";
    const entries = isHourly
        ? getTodayHourlyChartEntries()
        : getHistoryDays(range);

    const labels = entries.map(([key]) =>
        isHourly ? formatHistoryHour(key) : formatHistoryDate(key)
    );

    const focusMinutes = entries.map(([, data]) =>
        getRecordFocusMinutes(data)
    );

    const maxFocusMinutes = focusMinutes.reduce(
        (max, value) => Math.max(max, value),
        0
    );

    // Ensure the Y-axis adjusts clearly for small decimal values (e.g. 0.17 min, 2 min)
    // as well as full 20-minute sessions without flattening small values to zero.
    const suggestedYMax =
        maxFocusMinutes === 0
            ? 2
            : maxFocusMinutes < 1
                ? Number(Math.max(0.25, maxFocusMinutes * 1.4).toFixed(2))
                : maxFocusMinutes <= 5
                    ? Math.ceil(maxFocusMinutes * 1.25)
                    : undefined;

    if (progressChart) {
        progressChart.destroy();
    }

    progressChart = new window.Chart(canvas, {
        type: "line",

        data: {
            labels: labels,

            datasets: [
                {
                    label: "Focus Minutes",
                    data: focusMinutes,
                    borderColor: "#5b5ce2",
                    backgroundColor: "rgba(91, 92, 226, 0.16)",
                    pointBackgroundColor: "#5b5ce2",
                    pointBorderColor: "#ffffff",
                    pointBorderWidth: 2,
                    borderWidth: 3,
                    tension: 0.35,
                    fill: true,
                    pointRadius: isHourly
                        ? focusMinutes.map((value) => (value > 0 ? 5 : 2))
                        : 4,
                    pointHoverRadius: 6
                }
            ]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            plugins: {
                legend: {
                    display: true
                },

                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const entry = entries[context.dataIndex];
                            const record = entry ? entry[1] : null;
                            const mins = Number(context.parsed.y) || 0;
                            const formattedMins = formatFocusMinutes(mins);
                            const secs = getRecordFocusSeconds(record);

                            if (mins > 0 && mins < 1 && secs > 0) {
                                return ` Focus: ${formattedMins} min (${secs}s)`;
                            }

                            return ` Focus: ${formattedMins} min`;
                        }
                    }
                }
            },

            scales: {
                y: {
                    beginAtZero: true,
                    suggestedMax: suggestedYMax,

                    ticks: {
                        callback: function(value) {
                            const num = Number(value);
                            if (!Number.isFinite(num)) return value;
                            return `${formatFocusMinutes(num)} min`;
                        }
                    },

                    title: {
                        display: true,
                        text: "Focus Minutes"
                    }
                },

                x: {
                    title: {
                        display: true,
                        text: isHourly ? "Hour (Today — Local Time)" : "Date"
                    }
                }
            }
        }
    });
}


/* ---------------------------------------------------------
   Create / update history table
   --------------------------------------------------------- */

function updateHistoryTable(range = currentHistoryRange) {
    const tableBody =
        document.getElementById(
            "history-table-body"
        );

    const periodHeader =
        document.getElementById("history-period-header");

    if (!tableBody) {
        return;
    }

    const isHourly = historyView === "hourly";

    if (periodHeader) {
        periodHeader.textContent = isHourly ? "Hour" : "Date";
    }

    const entries = isHourly
        ? getTodayHourlyTableEntries()
        : getHistoryDays(range).slice().reverse();

    tableBody.innerHTML = "";

    if (entries.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5">
                    No progress recorded yet.
                </td>
            </tr>
        `;

        return;
    }

    entries.forEach(([key, data]) => {
        const row =
            document.createElement("tr");

        const label = isHourly
            ? formatHistoryHour(key)
            : formatHistoryDate(key);

        row.innerHTML = `
            <td>
                ${label}
            </td>

            <td>
                ${Number(data.sessions) || 0}
            </td>

            <td>
                ${Number(data.breaks) || 0}
            </td>

            <td>
                ${formatFocusMinutes(getRecordFocusMinutes(data))} min
            </td>

            <td>
                ${Number(data.adherence) || 0}%
            </td>
        `;

        tableBody.appendChild(row);
    });
}


/* ---------------------------------------------------------
   Update graph + table together
   --------------------------------------------------------- */

function updateProgressHistoryUI(range) {
    if (range !== undefined) {
        currentHistoryRange = range;
    }

    updateProgressChart(currentHistoryRange);
    updateHistoryTable(currentHistoryRange);
}


/* =========================================================
   BREAK FEEDBACK HISTORY & ANALYTICS
   ========================================================= */

function normalizeFeelingKey(value) {
    const normalized = String(value || "").toLowerCase().trim();
    if (normalized === "okay") return "neutral";
    if (FEEDBACK_META[normalized]) return normalized;
    return "neutral";
}

function getAllGenuineFeedbackRecords(passedRecords, { includeSample = false } = {}) {
    const rawList = [];
    const breakNumberById = new Map();

    try {
        const saved = localStorage.getItem("focusguardData");
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && Array.isArray(parsed.breakRecords)) {
                parsed.breakRecords.forEach((record) => {
                    if (
                        record &&
                        !isSampleDataEntry(record) &&
                        typeof record.id === "string" &&
                        record.id.trim() !== "" &&
                        Number.isFinite(Number(record.breakNumber)) &&
                        Number(record.breakNumber) > 0
                    ) {
                        breakNumberById.set(
                            record.id.trim(),
                            Math.floor(Number(record.breakNumber))
                        );
                    }
                });
            }
            if (!Array.isArray(passedRecords) && parsed && Array.isArray(parsed.feelingHistory)) {
                rawList.push(...parsed.feelingHistory);
            }
        }
    } catch (error) {
        // Ignore storage errors.
    }

    if (Array.isArray(passedRecords)) {
        rawList.push(...passedRecords);
    }

    // Merge any genuine historical feedback stored inside progressHistory days
    Object.values(progressHistory).forEach((dayData) => {
        if (
            dayData &&
            !isLegacyTestEntry(dayData) &&
            !isSampleDataEntry(dayData) &&
            Array.isArray(dayData.feelingHistory)
        ) {
            rawList.push(...dayData.feelingHistory);
        }
    });

    if (includeSample && isSampleDataLoaded()) {
        rawList.push(...demoData.feelingHistory);
    }

    // Deduplicate by breakId, breakNumber, feedbackId, or timestamp while preserving
    // each record's original internal break association without fabricating numbers from array positions.
    const seenFeedbackIds = new Set();
    const seenBreakIds = new Set();
    const seenBreakNumbers = new Set();
    const seenFallbackKeys = new Set();
    const deduplicated = [];

    rawList.forEach((entry) => {
        if (!entry || typeof entry !== "object" || isLegacyTestEntry(entry)) {
            return;
        }

        const isSample = isSampleDataEntry(entry);
        if (!includeSample && isSample) {
            return;
        }

        const feedbackIdKey =
            typeof entry.feedbackId === "string" && entry.feedbackId.trim() !== ""
                ? entry.feedbackId.trim()
                : "";
        const breakIdKey =
            typeof entry.breakId === "string" && entry.breakId.trim() !== ""
                ? entry.breakId.trim()
                : "";
        const parsedBreakNum =
            !isSample &&
            Number.isFinite(Number(entry.breakNumber)) &&
            Number(entry.breakNumber) > 0
                ? Math.floor(Number(entry.breakNumber))
                : null;
        const resolvedBreakNumber =
            parsedBreakNum ||
            (!isSample && breakIdKey && breakNumberById.has(breakIdKey)
                ? breakNumberById.get(breakIdKey)
                : null);

        const fallbackKey =
            entry.timestamp ||
            `${entry.date}-${entry.time}-${resolvedBreakNumber || ""}-${entry.feeling}`;

        if (
            (breakIdKey && seenBreakIds.has(breakIdKey)) ||
            (resolvedBreakNumber && seenBreakNumbers.has(resolvedBreakNumber)) ||
            (feedbackIdKey && seenFeedbackIds.has(feedbackIdKey)) ||
            (!breakIdKey &&
                !resolvedBreakNumber &&
                !feedbackIdKey &&
                seenFallbackKeys.has(fallbackKey))
        ) {
            return;
        }

        if (breakIdKey) seenBreakIds.add(breakIdKey);
        if (resolvedBreakNumber) seenBreakNumbers.add(resolvedBreakNumber);
        if (feedbackIdKey) seenFeedbackIds.add(feedbackIdKey);
        seenFallbackKeys.add(fallbackKey);

        const feelingKey = normalizeFeelingKey(entry.feeling);
        const meta = FEEDBACK_META[feelingKey];
        const rawTs =
            typeof entry.timestamp === "string" ? entry.timestamp.trim() : "";
        const isDateOnlyTs = /^\d{4}-\d{2}-\d{2}$/.test(rawTs);
        const ts = rawTs && !isDateOnlyTs ? new Date(rawTs) : null;
        const validTs = Boolean(ts && !Number.isNaN(ts.getTime()));

        const dateStr = isDateOnlyTs
            ? rawTs
            : validTs
                ? formatLocalDateKey(ts)
                : typeof entry.date === "string" &&
                  /^\d{4}-\d{2}-\d{2}$/.test(entry.date.trim())
                    ? entry.date.trim()
                    : "";

        const timeStr =
            entry.time ||
            (validTs
                ? ts.toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                    second: "2-digit"
                })
                : "—");

        const preservedFeedbackNum =
            !isSample &&
            Number.isFinite(Number(entry.feedbackNumber)) &&
            Number(entry.feedbackNumber) > 0
                ? Math.floor(Number(entry.feedbackNumber))
                : null;

        deduplicated.push({
            feedbackId: feedbackIdKey || null,
            feedbackNumber: preservedFeedbackNum,
            breakId: breakIdKey || null,
            breakNumber: resolvedBreakNumber,
            breakType:
                entry.breakType === "Manual" ? "Manual" : "Automatic",
            date: dateStr,
            time: timeStr,
            timestamp: entry.timestamp || "",
            feeling: feelingKey,
            feelingLabel: entry.feelingLabel || meta.label,
            isSampleData: isSample,
            dataTag: isSample ? DEMO_DATA_TAG : undefined
        });
    });

    deduplicated.sort((a, b) => {
        if (a.timestamp && b.timestamp && a.timestamp !== b.timestamp) {
            return a.timestamp.localeCompare(b.timestamp);
        }
        const breakNumA = a.breakNumber || 0;
        const breakNumB = b.breakNumber || 0;
        if (breakNumA !== breakNumB) {
            return breakNumA - breakNumB;
        }
        return (a.feedbackNumber || 0) - (b.feedbackNumber || 0);
    });

    return deduplicated;
}

function getAllCombinedFeedbackRecords(passedRecords) {
    return getAllGenuineFeedbackRecords(passedRecords, { includeSample: true });
}

function formatLocalDateKey(dateObj) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, "0");
    const day = String(dateObj.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function getFeedbackRecordDateKey(entry) {
    if (!entry || typeof entry !== "object") return "";

    if (typeof entry.timestamp === "string" && entry.timestamp.trim() !== "") {
        const rawTs = entry.timestamp.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawTs)) {
            return rawTs;
        }
        const parsed = new Date(rawTs);
        if (!Number.isNaN(parsed.getTime())) {
            return formatLocalDateKey(parsed);
        }
    }

    if (
        typeof entry.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(entry.date.trim())
    ) {
        return entry.date.trim();
    }

    return "";
}

function compareFeedbackNewestFirst(a, b) {
    const timeA = a && a.timestamp ? new Date(a.timestamp).getTime() : NaN;
    const timeB = b && b.timestamp ? new Date(b.timestamp).getTime() : NaN;
    const hasTimeA = Number.isFinite(timeA);
    const hasTimeB = Number.isFinite(timeB);

    if (hasTimeA && hasTimeB && timeA !== timeB) {
        return timeB - timeA;
    }

    const dateA = getFeedbackRecordDateKey(a);
    const dateB = getFeedbackRecordDateKey(b);
    if (dateA !== dateB) {
        return dateB.localeCompare(dateA);
    }

    const breakNumA = Number(a?.breakNumber) || 0;
    const breakNumB = Number(b?.breakNumber) || 0;
    if (breakNumA !== breakNumB) {
        return breakNumB - breakNumA;
    }

    const fbNumA = Number(a?.feedbackNumber) || 0;
    const fbNumB = Number(b?.feedbackNumber) || 0;
    if (fbNumA !== fbNumB) {
        return fbNumB - fbNumA;
    }

    const aIsSample = isSampleDataEntry(a) ? 1 : 0;
    const bIsSample = isSampleDataEntry(b) ? 1 : 0;
    return aIsSample - bIsSample;
}

function buildFeedbackFallbackKey(entry) {
    if (!entry || typeof entry !== "object") return "";
    const resolvedBreakNum =
        !isSampleDataEntry(entry) &&
        Number.isFinite(Number(entry.breakNumber)) &&
        Number(entry.breakNumber) > 0
            ? Math.floor(Number(entry.breakNumber))
            : "";
    return (
        entry.timestamp ||
        `${entry.date || ""}-${entry.time || ""}-${resolvedBreakNum}-${entry.feeling || ""}`
    );
}

function enforceFeedbackHistoryLimit(
    maxEntries = MAX_FEEDBACK_HISTORY_ENTRIES,
    passedGenuineRecords
) {
    const safeLimit = Math.max(
        1,
        Math.floor(Number(maxEntries) || MAX_FEEDBACK_HISTORY_ENTRIES)
    );
    const allCombined = getAllCombinedFeedbackRecords(passedGenuineRecords)
        .slice()
        .sort(compareFeedbackNewestFirst);

    const keptRecords = allCombined.slice(0, safeLimit);

    const keptFeedbackIds = new Set();
    const keptBreakIds = new Set();
    const keptBreakNumbers = new Set();
    const keptFallbackKeys = new Set();

    keptRecords.forEach((entry) => {
        if (entry.feedbackId) keptFeedbackIds.add(entry.feedbackId);
        if (entry.breakId) keptBreakIds.add(entry.breakId);
        if (entry.breakNumber) keptBreakNumbers.add(entry.breakNumber);
        const fbKey = buildFeedbackFallbackKey(entry);
        if (fbKey) keptFallbackKeys.add(fbKey);
    });

    const isEntryKept = (entry) => {
        if (!entry || typeof entry !== "object" || isLegacyTestEntry(entry)) {
            return false;
        }
        const fbId =
            typeof entry.feedbackId === "string" ? entry.feedbackId.trim() : "";
        const brkId =
            typeof entry.breakId === "string" ? entry.breakId.trim() : "";
        const brkNum =
            !isSampleDataEntry(entry) &&
            Number.isFinite(Number(entry.breakNumber)) &&
            Number(entry.breakNumber) > 0
                ? Math.floor(Number(entry.breakNumber))
                : null;

        if (fbId) return keptFeedbackIds.has(fbId);
        if (brkId) return keptBreakIds.has(brkId);
        if (brkNum !== null) return keptBreakNumbers.has(brkNum);

        return keptFallbackKeys.has(buildFeedbackFallbackKey(entry));
    };

    const filterAndDedupeRawList = (list) => {
        if (!Array.isArray(list)) return [];
        const seenFb = new Set();
        const seenBrk = new Set();
        const seenNum = new Set();
        const seenFbKey = new Set();

        return list.filter((entry) => {
            if (!isEntryKept(entry)) return false;

            const fbId =
                typeof entry.feedbackId === "string"
                    ? entry.feedbackId.trim()
                    : "";
            const brkId =
                typeof entry.breakId === "string" ? entry.breakId.trim() : "";
            const brkNum =
                !isSampleDataEntry(entry) &&
                Number.isFinite(Number(entry.breakNumber)) &&
                Number(entry.breakNumber) > 0
                    ? Math.floor(Number(entry.breakNumber))
                    : null;
            const fbKey = buildFeedbackFallbackKey(entry);

            if (
                (fbId && seenFb.has(fbId)) ||
                (brkId && seenBrk.has(brkId)) ||
                (brkNum !== null && seenNum.has(brkNum)) ||
                (!fbId && !brkId && brkNum === null && seenFbKey.has(fbKey))
            ) {
                return false;
            }

            if (fbId) seenFb.add(fbId);
            if (brkId) seenBrk.add(brkId);
            if (brkNum !== null) seenNum.add(brkNum);
            seenFbKey.add(fbKey);
            return true;
        });
    };

    // 1. Permanently prune demo feedback storage (preserving breakRecords & progressHistory sessions)
    if (isSampleDataLoaded()) {
        let demoChanged = false;
        const prunedDemoFeelings = filterAndDedupeRawList(demoData.feelingHistory);
        if (prunedDemoFeelings.length !== demoData.feelingHistory.length) {
            demoData.feelingHistory = prunedDemoFeelings;
            demoChanged = true;
        }

        Object.values(demoData.progressHistory).forEach((dayData) => {
            if (dayData && Array.isArray(dayData.feelingHistory)) {
                const prunedDay = filterAndDedupeRawList(dayData.feelingHistory);
                if (prunedDay.length !== dayData.feelingHistory.length) {
                    dayData.feelingHistory = prunedDay;
                    demoChanged = true;
                }
            }
        });

        if (demoChanged) {
            saveDemoDataToStorage(demoData);
        }
    }

    // 2. Permanently prune genuine progressHistory day feelingHistory arrays
    let historyChanged = false;
    Object.values(progressHistory).forEach((dayData) => {
        if (
            dayData &&
            !isLegacyTestEntry(dayData) &&
            Array.isArray(dayData.feelingHistory)
        ) {
            const prunedDay = filterAndDedupeRawList(dayData.feelingHistory);
            if (prunedDay.length !== dayData.feelingHistory.length) {
                dayData.feelingHistory = prunedDay;
                historyChanged = true;
            }
        }
    });
    if (historyChanged) {
        saveProgressHistory();
    }

    // 3. Permanently prune genuine focusguardData.feelingHistory (preserving all other fields)
    try {
        const raw = localStorage.getItem("focusguardData");
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.feelingHistory)) {
                const prunedGenuine = filterAndDedupeRawList(parsed.feelingHistory);
                if (prunedGenuine.length !== parsed.feelingHistory.length) {
                    parsed.feelingHistory = prunedGenuine;
                    localStorage.setItem("focusguardData", JSON.stringify(parsed));
                }
            }
        }
    } catch (error) {
        // Ignore storage errors.
    }

    return {
        keptRecords,
        keptGenuineRecords: keptRecords.filter((entry) => !entry.isSampleData),
        isEntryKept
    };
}

function filterFeedbackRecordsToWindow(
    records,
    days = MAX_FEEDBACK_HISTORY_ENTRIES,
    referenceDate = new Date()
) {
    if (!Array.isArray(records) || records.length === 0) {
        return [];
    }

    const latestSorted = records
        .slice()
        .sort(compareFeedbackNewestFirst)
        .slice(0, MAX_FEEDBACK_HISTORY_ENTRIES);

    const safeDays = Math.max(
        1,
        Math.floor(Number(days) || MAX_FEEDBACK_HISTORY_ENTRIES)
    );

    if (safeDays >= MAX_FEEDBACK_HISTORY_ENTRIES) {
        return latestSorted;
    }

    const endDate = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate()
    );
    const startDate = new Date(endDate);
    startDate.setDate(endDate.getDate() - (safeDays - 1));

    const startKey = formatLocalDateKey(startDate);
    const endKey = formatLocalDateKey(endDate);

    return latestSorted.filter((entry) => {
        const dateKey = getFeedbackRecordDateKey(entry);
        if (!dateKey) return false;
        return dateKey >= startKey && dateKey <= endKey;
    });
}

function calculateFeedbackAnalytics(records) {
    const counts = {
        tired: 0,
        neutral: 0,
        good: 0,
        great: 0
    };

    const mostRecentIndex = {
        tired: Infinity,
        neutral: Infinity,
        good: Infinity,
        great: Infinity
    };

    // Records are sorted newest to oldest, so a smaller index is more recent.
    records.forEach((entry, index) => {
        const key = normalizeFeelingKey(entry.feeling);
        if (counts[key] !== undefined) {
            counts[key] += 1;
            if (index < mostRecentIndex[key]) {
                mostRecentIndex[key] = index;
            }
        }
    });

    const total = records.length;
    const positiveCount = counts.good + counts.great;
    const negativeCount = counts.tired;

    const positivePct =
        total > 0 ? Math.round((positiveCount / total) * 100) : 0;
    const negativePct =
        total > 0 ? Math.round((negativeCount / total) * 100) : 0;

    let mostFrequent = "—";
    if (total > 0) {
        const keys = ["tired", "neutral", "good", "great"];
        let bestKey = keys[0];

        keys.forEach((key) => {
            if (
                counts[key] > counts[bestKey] ||
                (counts[key] === counts[bestKey] &&
                    mostRecentIndex[key] < mostRecentIndex[bestKey])
            ) {
                bestKey = key;
            }
        });

        mostFrequent = FEEDBACK_META[bestKey].label;
    }

    return {
        total,
        counts,
        positivePct,
        negativePct,
        mostFrequent
    };
}

function getFeedbackRangeLabel(days = currentFeedbackRange) {
    if (days === 1) {
        return "Today";
    }
    return `Last ${days} Days`;
}

function updateFeedbackChartTypeButtons() {
    document.querySelectorAll(".feedback-chart-type-btn").forEach((btn) => {
        const isActive = btn.dataset.chartType === currentFeedbackChartType;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    });
}

function getResponsiveFeedbackChartLayout(chartType = currentFeedbackChartType) {
    const viewportWidth =
        typeof window !== "undefined" && Number.isFinite(window.innerWidth)
            ? window.innerWidth
            : 1024;
    const isPie = chartType !== "bar";

    if (viewportWidth <= 480) {
        return {
            aspectRatio: isPie ? 1.15 : 1.35,
            legendPadding: 10,
            legendFontSize: 11
        };
    }

    if (viewportWidth <= 768) {
        return {
            aspectRatio: isPie ? 1.6 : 1.9,
            legendPadding: 12,
            legendFontSize: 12
        };
    }

    return {
        aspectRatio: isPie ? 2.4 : 2.6,
        legendPadding: 16,
        legendFontSize: 12
    };
}

function destroyFeedbackChart(canvas) {
    if (feedbackChartResizeTimer !== null) {
        clearTimeout(feedbackChartResizeTimer);
        feedbackChartResizeTimer = null;
    }

    const previousChart = feedbackChart;
    feedbackChart = null;

    if (previousChart && typeof previousChart.destroy === "function") {
        try {
            previousChart.destroy();
        } catch (error) {
            // Ignore cleanup errors on already-detached chart instances.
        }
    }

    if (
        canvas &&
        typeof window !== "undefined" &&
        window.Chart &&
        typeof window.Chart.getChart === "function"
    ) {
        const existingInstance = window.Chart.getChart(canvas);
        if (
            existingInstance &&
            existingInstance !== previousChart &&
            typeof existingInstance.destroy === "function"
        ) {
            try {
                existingInstance.destroy();
            } catch (error) {
                // Ignore cleanup errors on orphaned chart instances.
            }
        }
    }
}

function handleFeedbackChartResize() {
    if (!feedbackChart || typeof feedbackChart !== "object") {
        return;
    }

    const canvas =
        feedbackChart.canvas ||
        document.getElementById("feedback-distribution-chart");
    if (canvas && canvas.classList && canvas.classList.contains("hidden")) {
        return;
    }

    const activeChartType =
        (feedbackChart.config && feedbackChart.config.type === "bar") ||
        currentFeedbackChartType === "bar"
            ? "bar"
            : "pie";
    const layout = getResponsiveFeedbackChartLayout(activeChartType);

    if (feedbackChart.options) {
        feedbackChart.options.maintainAspectRatio = true;
        feedbackChart.options.aspectRatio = layout.aspectRatio;
        if (
            feedbackChart.options.plugins &&
            feedbackChart.options.plugins.legend &&
            feedbackChart.options.plugins.legend.labels
        ) {
            feedbackChart.options.plugins.legend.labels.padding =
                layout.legendPadding;
            if (feedbackChart.options.plugins.legend.labels.font) {
                feedbackChart.options.plugins.legend.labels.font.size =
                    layout.legendFontSize;
            }
        }
    }

    if (typeof feedbackChart.resize === "function") {
        feedbackChart.resize();
    }
    if (typeof feedbackChart.update === "function") {
        feedbackChart.update("none");
    }
}

function setupFeedbackChartResizeListener() {
    if (
        feedbackResizeListenerBound ||
        typeof window === "undefined" ||
        typeof window.addEventListener !== "function"
    ) {
        return;
    }

    feedbackResizeListenerBound = true;

    const scheduleResize = () => {
        if (feedbackChartResizeTimer !== null) {
            clearTimeout(feedbackChartResizeTimer);
        }
        feedbackChartResizeTimer = setTimeout(() => {
            feedbackChartResizeTimer = null;
            handleFeedbackChartResize();
        }, 120);
    };

    window.addEventListener("resize", scheduleResize);
    window.addEventListener("orientationchange", scheduleResize);
}

function updateFeedbackChart(
    counts,
    days = currentFeedbackRange,
    chartType = currentFeedbackChartType
) {
    setupFeedbackChartResizeListener();

    const canvas = document.getElementById("feedback-distribution-chart");
    const periodEl = document.getElementById("feedback-chart-period");
    const emptyEl = document.getElementById("feedback-chart-empty");

    if (periodEl) {
        periodEl.textContent = getFeedbackRangeLabel(days);
    }

    const safeCounts = {
        tired: Number(counts?.tired) || 0,
        neutral: Number(counts?.neutral) || 0,
        good: Number(counts?.good) || 0,
        great: Number(counts?.great) || 0
    };
    const values = [
        safeCounts.tired,
        safeCounts.neutral,
        safeCounts.good,
        safeCounts.great
    ];
    const total = values.reduce((sum, val) => sum + val, 0);
    const normalizedType = chartType === "bar" ? "bar" : "pie";

    // Safely destroy any existing Chart.js instance before re-initializing.
    destroyFeedbackChart(canvas);

    if (!canvas) {
        return;
    }

    if (total === 0 && normalizedType === "pie") {
        canvas.classList.add("hidden");
        if (emptyEl) {
            emptyEl.textContent = getFeedbackEmptyMessage(days);
            emptyEl.classList.remove("hidden");
        }
        return;
    }

    canvas.classList.remove("hidden");
    if (emptyEl) {
        emptyEl.classList.add("hidden");
    }

    if (typeof window.Chart === "undefined") {
        return;
    }

    const layout = getResponsiveFeedbackChartLayout(normalizedType);

    const isDark =
        typeof document !== "undefined" &&
        document.body &&
        document.body.classList.contains("dark-mode");
    const textColor = isDark ? "#f4f6fb" : "#172033";
    const mutedColor = isDark ? "#a9b1c1" : "#687386";
    const gridColor = isDark
        ? "rgba(255, 255, 255, 0.08)"
        : "rgba(23, 32, 51, 0.08)";
    const sliceBorderColor = isDark ? "#181c26" : "#ffffff";

    const labels = ["Tired", "Okay", "Good", "Great"];
    const backgroundColors = [
        "rgba(216, 91, 103, 0.85)",
        "rgba(231, 166, 43, 0.85)",
        "rgba(91, 92, 226, 0.85)",
        "rgba(32, 163, 106, 0.85)"
    ];
    const borderColors = [
        "#d85b67",
        "#e7a62b",
        "#5b5ce2",
        "#20a36a"
    ];

    const tooltipCallbacks = {
        label: function(context) {
            const label = context.label || "";
            const value = Number(context.raw) || 0;
            const pct = total > 0 ? Math.round((value / total) * 100) : 0;
            const noun = value === 1 ? "response" : "responses";
            return `${label}: ${value} ${noun} (${pct}%)`;
        }
    };

    if (normalizedType === "pie") {
        feedbackChart = new window.Chart(canvas, {
            type: "pie",
            data: {
                labels,
                datasets: [
                    {
                        label: "Feeling Distribution",
                        data: values,
                        backgroundColor: backgroundColors,
                        borderColor: sliceBorderColor,
                        borderWidth: 2,
                        hoverOffset: 8
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                aspectRatio: layout.aspectRatio,
                plugins: {
                    legend: {
                        display: true,
                        position: "bottom",
                        labels: {
                            color: textColor,
                            padding: layout.legendPadding,
                            usePointStyle: true,
                            pointStyle: "circle",
                            font: {
                                size: layout.legendFontSize,
                                weight: "600"
                            },
                            generateLabels: function(chart) {
                                const dataset = chart.data.datasets[0];
                                return chart.data.labels.map((label, idx) => {
                                    const val = Number(dataset.data[idx]) || 0;
                                    const pct =
                                        total > 0
                                            ? Math.round((val / total) * 100)
                                            : 0;
                                    return {
                                        text: `${label} (${val} · ${pct}%)`,
                                        fillStyle: dataset.backgroundColor[idx],
                                        strokeStyle: borderColors[idx],
                                        lineWidth: 1,
                                        fontColor: textColor,
                                        hidden: !chart.getDataVisibility(idx),
                                        index: idx
                                    };
                                });
                            }
                        }
                    },
                    tooltip: {
                        callbacks: tooltipCallbacks
                    }
                }
            }
        });
        return;
    }

    feedbackChart = new window.Chart(canvas, {
        type: "bar",
        data: {
            labels,
            datasets: [
                {
                    label: "Feedback Responses",
                    data: values,
                    backgroundColor: backgroundColors,
                    borderColor: borderColors,
                    borderWidth: 2,
                    borderRadius: 10
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            aspectRatio: layout.aspectRatio,
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: tooltipCallbacks
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    grid: {
                        color: gridColor
                    },
                    ticks: {
                        color: mutedColor,
                        precision: 0,
                        stepSize: 1
                    },
                    title: {
                        display: true,
                        text: "Responses",
                        color: mutedColor
                    }
                },
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        color: textColor
                    },
                    title: {
                        display: true,
                        text: "Feeling",
                        color: mutedColor
                    }
                }
            }
        }
    });
}

function getFeedbackEmptyMessage(days = currentFeedbackRange) {
    if (days === 1) {
        return "No break feedback submitted today.";
    }
    return `No break feedback submitted in the last ${days} days.`;
}

function normalizeFeedbackRange(range) {
    const parsed = Number(range);
    return ALLOWED_FEEDBACK_RANGES.includes(parsed)
        ? parsed
        : FEEDBACK_HISTORY_WINDOW_DAYS;
}

function updateFeedbackFilterButtons() {
    document.querySelectorAll(".feedback-filter-btn").forEach((btn) => {
        const btnRange = Number(btn.dataset.feedbackRange);
        const isActive = btnRange === currentFeedbackRange;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    });
}

function updateFeedbackHistoryTable(records, days = currentFeedbackRange) {
    const tableBody = document.getElementById("feedback-history-table-body");
    if (!tableBody) {
        return;
    }

    tableBody.innerHTML = "";

    if (records.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5">
                    ${getFeedbackEmptyMessage(days)}
                </td>
            </tr>
        `;
        return;
    }

    records.forEach((entry, index) => {
        const row = document.createElement("tr");
        const meta = FEEDBACK_META[entry.feeling] || FEEDBACK_META.neutral;
        const breakTypeClass =
            entry.breakType === "Manual"
                ? "break-type-manual"
                : "break-type-automatic";
        const serialNumber = index + 1;

        // Preserve original internal break association as non-visible metadata;
        // display-only Sl. No. never overwrites or acts as a permanent identifier.
        if (entry.breakId) {
            row.dataset.breakId = entry.breakId;
        }
        if (entry.breakNumber !== null && entry.breakNumber !== undefined) {
            row.dataset.breakNumber = String(entry.breakNumber);
        }
        if (entry.feedbackId) {
            row.dataset.feedbackId = entry.feedbackId;
        }
        if (entry.isSampleData) {
            row.dataset.sampleData = "true";
            row.dataset.dataTag = entry.dataTag || DEMO_DATA_TAG;
        }

        row.innerHTML = `
            <td>${formatHistoryDate(entry.date)}</td>
            <td>${entry.time}</td>
            <td class="feedback-sl-no">${serialNumber}</td>
            <td>
                <span class="break-type-tag ${breakTypeClass}">
                    ${entry.breakType}
                </span>
            </td>
            <td>
                <span class="feeling-badge ${meta.badgeClass}">
                    <span aria-hidden="true">${meta.emoji}</span>
                    ${meta.label}
                </span>
            </td>
        `;

        tableBody.appendChild(row);
    });
}

function updateFeedbackHistoryUI(passedRecords, range) {
    if (range !== undefined) {
        currentFeedbackRange = normalizeFeedbackRange(range);
    }

    updateFeedbackFilterButtons();

    // Keep all historical records intact in storage; filter only the active display window.
    const allRecords = getAllCombinedFeedbackRecords(passedRecords);
    const records = filterFeedbackRecordsToWindow(
        allRecords,
        currentFeedbackRange
    );
    const analytics = calculateFeedbackAnalytics(records);

    const totalEl = document.getElementById("feedback-total-count");
    const positiveEl = document.getElementById("feedback-positive-pct");
    const negativeEl = document.getElementById("feedback-negative-pct");
    const mostFrequentEl = document.getElementById("feedback-most-frequent");

    const tiredEl = document.getElementById("feedback-count-tired");
    const okayEl = document.getElementById("feedback-count-okay");
    const goodEl = document.getElementById("feedback-count-good");
    const greatEl = document.getElementById("feedback-count-great");

    if (totalEl) totalEl.textContent = String(analytics.total);
    if (positiveEl) positiveEl.textContent = `${analytics.positivePct}%`;
    if (negativeEl) negativeEl.textContent = `${analytics.negativePct}%`;
    if (mostFrequentEl) mostFrequentEl.textContent = analytics.mostFrequent;

    if (tiredEl) tiredEl.textContent = String(analytics.counts.tired);
    if (okayEl) okayEl.textContent = String(analytics.counts.neutral);
    if (goodEl) goodEl.textContent = String(analytics.counts.good);
    if (greatEl) greatEl.textContent = String(analytics.counts.great);

    updateFeedbackChart(
        analytics.counts,
        currentFeedbackRange,
        currentFeedbackChartType
    );
    updateFeedbackHistoryTable(records, currentFeedbackRange);
}

function setupFeedbackChartTypeToggle() {
    const toggleButtons = document.querySelectorAll(".feedback-chart-type-btn");

    toggleButtons.forEach((button) => {
        button.addEventListener("click", function() {
            const nextType = this.dataset.chartType === "bar" ? "bar" : "pie";
            if (nextType === currentFeedbackChartType) return;

            currentFeedbackChartType = nextType;
            updateFeedbackChartTypeButtons();
            updateFeedbackHistoryUI();
        });
    });

    const themeBtn = document.getElementById("theme-toggle-btn");
    themeBtn?.addEventListener("click", () => {
        setTimeout(() => {
            updateFeedbackHistoryUI();
        }, 0);
    });

    updateFeedbackChartTypeButtons();
}

function setupFeedbackFilters() {
    const feedbackButtons = document.querySelectorAll(".feedback-filter-btn");

    feedbackButtons.forEach((button) => {
        button.addEventListener("click", function() {
            const nextRange = normalizeFeedbackRange(this.dataset.feedbackRange);
            updateFeedbackHistoryUI(undefined, nextRange);
        });
    });

    updateFeedbackFilterButtons();
}

function setupFeedbackInfoPopover() {
    const controlEl = document.getElementById("feedback-window-control");
    const infoBtn = document.getElementById("feedback-info-btn");
    const popoverEl = document.getElementById("feedback-info-popover");
    const closeBtn = document.getElementById("feedback-info-close-btn");

    if (!controlEl || !infoBtn || !popoverEl) {
        return;
    }

    function setPopoverOpen(isOpen) {
        popoverEl.classList.toggle("hidden", !isOpen);
        popoverEl.setAttribute("aria-hidden", String(!isOpen));
        infoBtn.setAttribute("aria-expanded", String(isOpen));
        infoBtn.classList.toggle("is-open", isOpen);
    }

    infoBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        const currentlyOpen = !popoverEl.classList.contains("hidden");
        setPopoverOpen(!currentlyOpen);
    });

    closeBtn?.addEventListener("click", (event) => {
        event.stopPropagation();
        setPopoverOpen(false);
        infoBtn.focus();
    });

    document.addEventListener("click", (event) => {
        if (
            !popoverEl.classList.contains("hidden") &&
            !controlEl.contains(event.target)
        ) {
            setPopoverOpen(false);
        }
    });

    document.addEventListener("keydown", (event) => {
        if (
            event.key === "Escape" &&
            !popoverEl.classList.contains("hidden")
        ) {
            setPopoverOpen(false);
            infoBtn.focus();
        }
    });
}


/* ---------------------------------------------------------
   Automatic One-Time Sample / Demo Data Initialization
   (Coexists with genuine user records without overwriting)
   --------------------------------------------------------- */

function isDemoInitializedFlagSet() {
    try {
        return localStorage.getItem(DEMO_INITIALIZED_KEY) === "true";
    } catch (error) {
        return false;
    }
}

function markDemoInitialized() {
    try {
        localStorage.setItem(DEMO_INITIALIZED_KEY, "true");
    } catch (error) {
        // Ignore storage restrictions.
    }
}

function ensureSampleDemoDataInitialized() {
    const existing = loadDemoDataFromStorage();
    if (existing) {
        demoData = existing;
        if (!isDemoInitializedFlagSet()) {
            markDemoInitialized();
        }
        enforceFeedbackHistoryLimit(MAX_FEEDBACK_HISTORY_ENTRIES);
        return demoData;
    }

    if (isDemoInitializedFlagSet()) {
        demoData = null;
        enforceFeedbackHistoryLimit(MAX_FEEDBACK_HISTORY_ENTRIES);
        return null;
    }

    const generated = generateSampleDemoData(new Date());
    if (saveDemoDataToStorage(generated)) {
        demoData = generated;
        markDemoInitialized();
    } else {
        demoData = generated;
    }

    enforceFeedbackHistoryLimit(MAX_FEEDBACK_HISTORY_ENTRIES);
    return demoData;
}

window.focusGuardDemo = {
    STORAGE_KEY: DEMO_DATA_KEY,
    INITIALIZED_KEY: DEMO_INITIALIZED_KEY,
    TAG: DEMO_DATA_TAG,
    isLoaded: () => isSampleDataLoaded(),
    getBreakRecords: () =>
        isSampleDataLoaded()
            ? demoData.breakRecords.map((record) => ({ ...record }))
            : [],
    getTodayBreakRecords: () => {
        if (!isSampleDataLoaded()) return [];
        const todayKey = getTodayKey();
        return demoData.breakRecords
            .filter((record) => record && record.date === todayKey)
            .map((record) => ({ ...record }));
    },
    getTodaySummary: () => {
        if (!isSampleDataLoaded()) {
            return {
                sessions: 0,
                breaks: 0,
                automaticBreaks: 0,
                manualBreaks: 0,
                eligibleAutomaticOpportunities: 0,
                focusSeconds: 0
            };
        }
        const todayKey = getTodayKey();
        const todayDemo = demoData.progressHistory[todayKey];
        if (!todayDemo) {
            return {
                sessions: 0,
                breaks: 0,
                automaticBreaks: 0,
                manualBreaks: 0,
                eligibleAutomaticOpportunities: 0,
                focusSeconds: 0
            };
        }
        return {
            sessions: Number(todayDemo.sessions) || 0,
            breaks: Number(todayDemo.breaks) || 0,
            automaticBreaks: Number(todayDemo.automaticBreaks) || 0,
            manualBreaks: Number(todayDemo.manualBreaks) || 0,
            eligibleAutomaticOpportunities:
                Number(todayDemo.eligibleAutomaticOpportunities) || 0,
            focusSeconds: getRecordFocusSeconds(todayDemo)
        };
    },
    getFeedbackRecords: () =>
        isSampleDataLoaded()
            ? demoData.feelingHistory.map((entry) => ({ ...entry }))
            : [],
    getProgressHistoryMap: () =>
        isSampleDataLoaded() ? { ...demoData.progressHistory } : {}
};

// Ensure sample records are initialized once before DOMContentLoaded handlers read stats.
ensureSampleDemoDataInitialized();

window.updateFeedbackHistoryUI = updateFeedbackHistoryUI;
window.filterFeedbackRecordsToWindow = filterFeedbackRecordsToWindow;
window.enforceFeedbackHistoryLimit = enforceFeedbackHistoryLimit;
window.FEEDBACK_HISTORY_WINDOW_DAYS = FEEDBACK_HISTORY_WINDOW_DAYS;
window.MAX_FEEDBACK_HISTORY_ENTRIES = MAX_FEEDBACK_HISTORY_ENTRIES;
window.getCurrentHistoryRange = () => currentHistoryRange;
window.getCurrentFeedbackRange = () => currentFeedbackRange;
window.getCurrentFeedbackChartType = () => currentFeedbackChartType;


/* ---------------------------------------------------------
   History filter buttons (Daily range + Daily/Hourly view)
   --------------------------------------------------------- */

function setHistoryView(view) {
    historyView = view === "hourly" ? "hourly" : "daily";

    document.querySelectorAll(".history-view-filter").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.view === historyView);
    });
}

function setupHistoryFilters() {
    const rangeButtons =
        document.querySelectorAll(".history-filter");

    rangeButtons.forEach((button) => {
        button.addEventListener("click", function() {
            rangeButtons.forEach((btn) => {
                btn.classList.remove("active");
            });

            this.classList.add("active");

            const rangeValue =
                this.dataset.range;

            const range =
                rangeValue === "all"
                    ? "all"
                    : Number(rangeValue);

            if (historyView !== "daily") {
                setHistoryView("daily");
            }

            updateProgressHistoryUI(range);
        });
    });

    const viewButtons =
        document.querySelectorAll(".history-view-filter");

    viewButtons.forEach((button) => {
        button.addEventListener("click", function() {
            setHistoryView(this.dataset.view);
            updateProgressHistoryUI(currentHistoryRange);
        });
    });
}


/* ---------------------------------------------------------
   Initialize history
   --------------------------------------------------------- */

function initializeProgressHistory() {
    cleanupLegacyTestData();
    ensureSampleDemoDataInitialized();
    enforceFeedbackHistoryLimit(MAX_FEEDBACK_HISTORY_ENTRIES);
    getTodayHistory();
    updateTodayHistory();
    saveProgressHistory();

    setupHistoryFilters();
    setupFeedbackFilters();
    setupFeedbackChartTypeToggle();
    setupFeedbackChartResizeListener();
    setupFeedbackInfoPopover();
    updateProgressHistoryUI(currentHistoryRange);
    updateFeedbackHistoryUI();
}


/* ---------------------------------------------------------
   Start history system after page loads
   --------------------------------------------------------- */

document.addEventListener(
    "DOMContentLoaded",
    function() {
        initializeProgressHistory();
    }
);
