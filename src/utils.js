const config = require("./config");

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const dateFormatterCache = new Map();

function getDateFormatter(timeZone) {
  if (!dateFormatterCache.has(timeZone)) {
    dateFormatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      })
    );
  }
  return dateFormatterCache.get(timeZone);
}

function formatDateInTimeZone(date, timeZone) {
  const parts = getDateFormatter(timeZone).formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  return `${map.year}-${map.month}-${map.day}`;
}

function toDateOnly(input, timeZone = config.timeZone) {
  if (typeof input === "string" && DATE_ONLY_PATTERN.test(input)) {
    return input;
  }

  const date = new Date(input);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return formatDateInTimeZone(date, timeZone);
}

function todayDateOnly(timeZone = config.timeZone) {
  return toDateOnly(new Date(), timeZone);
}

function isSameDay(dateA, dateB, timeZone = config.timeZone) {
  return toDateOnly(dateA, timeZone) === toDateOnly(dateB, timeZone);
}

module.exports = {
  toDateOnly,
  todayDateOnly,
  isSameDay
};
