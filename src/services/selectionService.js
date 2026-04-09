const { randomInt } = require("crypto");
const { pool } = require("../db");

async function selectDishwasherForDate(date, conn, options = {}) {
  const db = conn || pool;
  const excludedUserIds = new Set((options.excludeUserIds || []).map(Number).filter(Boolean));

  const [users] = await db.query(
    `
    SELECT u.id, u.name, u.score, u.last_dishwash_at
    FROM users u
    LEFT JOIN absences a ON a.user_id = u.id AND a.absent_date = ?
    WHERE u.is_active = 1 AND a.id IS NULL
    ORDER BY u.id
    `,
    [date]
  );

  if (users.length === 0) {
    throw new Error("Không có người khả dụng để rửa bát trong ngày này.");
  }

  const usersAfterStrictExclusion = users.filter((u) => !excludedUserIds.has(u.id));
  if (usersAfterStrictExclusion.length === 0) {
    throw new Error("Không còn người rửa bát hợp lệ sau khi loại người nấu ăn hôm nay.");
  }

  const [lastRows] = await db.query(
    `
    SELECT id, name, last_dishwash_at
    FROM users
    WHERE is_active = 1 AND last_dishwash_at IS NOT NULL
    ORDER BY last_dishwash_at DESC, id DESC
    LIMIT 1
    `
  );

  const excludedUserId = lastRows.length > 0 ? lastRows[0].id : null;

  let eligibleUsers = usersAfterStrictExclusion;
  if (excludedUserId) {
    const filtered = usersAfterStrictExclusion.filter((u) => u.id !== excludedUserId);
    if (filtered.length > 0) {
      eligibleUsers = filtered;
    }
  }

  const minScore = Math.min(...eligibleUsers.map((u) => Number(u.score)));
  const candidates = eligibleUsers.filter((u) => Number(u.score) === minScore);
  const selected = candidates[randomInt(candidates.length)];

  return {
    selected,
    candidates,
    excludedUserId
  };
}

module.exports = {
  selectDishwasherForDate
};
