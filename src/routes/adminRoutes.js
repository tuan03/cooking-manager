const express = require("express");
const { pool, withTransaction } = require("../db");
const { requireAdmin } = require("../middleware/auth");
const { recalculateUserScores } = require("../services/scoreService");
const { selectDishwasherForDate } = require("../services/selectionService");
const { todayDateOnly, toDateOnly } = require("../utils");

const VALID_ACTIONS = ["COOKING", "RICE", "DISHWASH"];

function redirectWithMessage(res, path, message, type = "success") {
  const [basePath, queryString] = path.split("?");
  const params = new URLSearchParams(queryString || "");
  params.set("message", message);
  params.set("type", type);
  return res.redirect(`${basePath}?${params.toString()}`);
}

function normalizeArray(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  return [value];
}

function parseIdArray(value) {
  return Array.from(new Set(normalizeArray(value).map(Number).filter(Boolean)));
}

async function writeAudit(conn, entityType, entityId, operation, changedBy, detail) {
  await conn.query(
    `
      INSERT INTO audit_logs (entity_type, entity_id, operation, changed_by, detail_json)
      VALUES (?, ?, ?, ?, ?)
    `,
    [entityType, entityId, operation, changedBy, JSON.stringify(detail || {})]
  );
}

async function canEditDate(conn, logDate) {
  const today = todayDateOnly();
  if (logDate === today) {
    return true;
  }

  const [[logRow]] = await conn.query(
    `
      SELECT
        (SELECT COUNT(*) FROM action_logs WHERE log_date = ?) AS action_count,
        (SELECT COUNT(*) FROM absences WHERE absent_date = ?) AS absence_count,
        (SELECT COUNT(*) FROM dishwash_selections WHERE log_date = ?) AS selection_count
    `,
    [logDate, logDate, logDate]
  );

  return Number(logRow.action_count) === 0 && Number(logRow.absence_count) === 0 && Number(logRow.selection_count) === 0;
}

async function ensureUsersExist(conn, userIds) {
  if (userIds.length === 0) {
    return;
  }

  const [rows] = await conn.query(
    `SELECT id FROM users WHERE id IN (${userIds.map(() => "?").join(",")}) AND is_active = 1`,
    userIds
  );

  if (rows.length !== userIds.length) {
    throw new Error("Có người dùng không hợp lệ hoặc đã bị khóa.");
  }
}

async function replaceSingleActionLog(conn, { logDate, action, userId, actor, enforceSameDay = true }) {
  const [existingRows] = await conn.query(
    "SELECT id, user_id FROM action_logs WHERE log_date = ? AND action = ? ORDER BY id",
    [logDate, action]
  );

  if (enforceSameDay && existingRows.length > 0 && logDate !== todayDateOnly()) {
    throw new Error("Chỉ được sửa bản ghi trong ngày hiện tại.");
  }

  await conn.query("DELETE FROM action_logs WHERE log_date = ? AND action = ?", [logDate, action]);

  const [insertResult] = await conn.query(
    "INSERT INTO action_logs (log_date, action, user_id, created_by, updated_by) VALUES (?, ?, ?, ?, ?)",
    [logDate, action, userId, actor, actor]
  );

  await writeAudit(conn, "action_logs", insertResult.insertId, existingRows.length > 0 ? "UPDATE" : "CREATE", actor, {
    logDate,
    action,
    beforeUserIds: existingRows.map((x) => x.user_id),
    afterUserIds: [userId]
  });
}

async function replaceCookingLogs(conn, { logDate, userIds, actor, enforceSameDay = true }) {
  const [existingRows] = await conn.query(
    "SELECT id, user_id FROM action_logs WHERE log_date = ? AND action = 'COOKING' ORDER BY id",
    [logDate]
  );

  if (enforceSameDay && existingRows.length > 0 && logDate !== todayDateOnly()) {
    throw new Error("Chỉ được sửa bản ghi trong ngày hiện tại.");
  }

  await conn.query("DELETE FROM action_logs WHERE log_date = ? AND action = 'COOKING'", [logDate]);

  const insertedIds = [];
  for (const userId of userIds) {
    const [insertResult] = await conn.query(
      "INSERT INTO action_logs (log_date, action, user_id, created_by, updated_by) VALUES (?, 'COOKING', ?, ?, ?)",
      [logDate, userId, actor, actor]
    );
    insertedIds.push(insertResult.insertId);
  }

  await writeAudit(conn, "action_logs", insertedIds[0] || null, existingRows.length > 0 ? "UPDATE" : "CREATE", actor, {
    logDate,
    action: "COOKING",
    beforeUserIds: existingRows.map((x) => x.user_id),
    afterUserIds: userIds
  });
}

async function upsertDishwashSelection(conn, { logDate, selectedUserId, excludedUserId, candidateUserIds, mode, actor }) {
  await conn.query(
    `
      INSERT INTO dishwash_selections (log_date, selected_user_id, excluded_user_id, candidate_user_ids, selection_mode, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        selected_user_id = VALUES(selected_user_id),
        excluded_user_id = VALUES(excluded_user_id),
        candidate_user_ids = VALUES(candidate_user_ids),
        selection_mode = VALUES(selection_mode),
        created_by = VALUES(created_by)
    `,
    [logDate, selectedUserId, excludedUserId, JSON.stringify(candidateUserIds), mode, actor]
  );

  await writeAudit(conn, "dishwash_selections", null, "UPDATE", actor, {
    logDate,
    selectedUserId,
    excludedUserId,
    candidateUserIds,
    mode
  });
}

async function isCookingOnDate(conn, logDate, userId) {
  const [[row]] = await conn.query(
    "SELECT id FROM action_logs WHERE log_date = ? AND action = 'COOKING' AND user_id = ? LIMIT 1",
    [logDate, userId]
  );
  return Boolean(row);
}

const router = express.Router();
router.use(requireAdmin);

router.get("/", async (req, res, next) => {
  try {
    const today = todayDateOnly();
    const selectedDate = toDateOnly(req.query.date) || today;

    const [users] = await pool.query(
      "SELECT id, name, score, is_active FROM users ORDER BY is_active DESC, name ASC"
    );

    const [weights] = await pool.query("SELECT action, points FROM weights ORDER BY action");
    const [todayLogs] = await pool.query("SELECT action, user_id FROM action_logs WHERE log_date = ? ORDER BY id", [selectedDate]);
    const [todayAbsences] = await pool.query("SELECT user_id FROM absences WHERE absent_date = ?", [selectedDate]);
    const [todaySelection] = await pool.query(
      `
      SELECT s.log_date, s.selected_user_id, s.selection_mode, u.name AS selected_name
      FROM dishwash_selections s
      JOIN users u ON u.id = s.selected_user_id
      WHERE s.log_date = ?
      LIMIT 1
      `,
      [selectedDate]
    );

    const todayCookingIds = todayLogs.filter((x) => x.action === "COOKING").map((x) => x.user_id);
    const todayRiceRow = todayLogs.find((x) => x.action === "RICE");

    return res.render("admin_dashboard", {
      today,
      selectedDate,
      users,
      weights,
      todayCookingIds,
      todayRiceId: todayRiceRow ? todayRiceRow.user_id : null,
      todayAbsenceIds: todayAbsences.map((a) => a.user_id),
      todaySelection: todaySelection[0] || null
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/daily/auto", async (req, res) => {
  const actor = req.session.username || "admin";
  const logDate = toDateOnly(req.body.logDate || new Date());
  const redirectPath = `/admin?date=${encodeURIComponent(logDate || "")}`;
  const cookingUserIds = parseIdArray(req.body.cookingUserIds);
  const riceUserId = Number(req.body.riceUserId);
  const manualDishwasherUserId = Number(req.body.manualDishwasherUserId) || null;
  const absentUserIds = parseIdArray(req.body.absentUserIds);

  if (!logDate || cookingUserIds.length === 0 || !riceUserId) {
    return redirectWithMessage(res, redirectPath, "Dữ liệu không hợp lệ. Cần chọn ít nhất 1 người nấu ăn và 1 người nấu cơm.", "error");
  }

  const invalidCooking = cookingUserIds.filter((id) => absentUserIds.includes(id));
  if (invalidCooking.length > 0 || absentUserIds.includes(riceUserId) || (manualDishwasherUserId && absentUserIds.includes(manualDishwasherUserId))) {
    return redirectWithMessage(res, redirectPath, "Người vắng mặt không thể được chọn để nấu hoặc rửa bát.", "error");
  }

  if (manualDishwasherUserId && cookingUserIds.includes(manualDishwasherUserId)) {
    return redirectWithMessage(res, redirectPath, "Theo rule mới, người đã nấu ăn hôm đó không được rửa bát.", "error");
  }

  try {
    const result = await withTransaction(async (conn) => {
      const allUserIds = Array.from(
        new Set([
          ...cookingUserIds,
          riceUserId,
          ...(manualDishwasherUserId ? [manualDishwasherUserId] : []),
          ...absentUserIds
        ])
      );
      await ensureUsersExist(conn, allUserIds);

      await conn.query("DELETE FROM absences WHERE absent_date = ?", [logDate]);
      for (const userId of absentUserIds) {
        await conn.query(
          "INSERT INTO absences (absent_date, user_id, created_by, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE updated_by = VALUES(updated_by)",
          [logDate, userId, actor, actor]
        );
      }

      await writeAudit(conn, "absences", null, "UPDATE", actor, {
        logDate,
        absentUserIds
      });

      await replaceCookingLogs(conn, {
        logDate,
        userIds: cookingUserIds,
        actor,
        enforceSameDay: false
      });

      await replaceSingleActionLog(conn, {
        logDate,
        action: "RICE",
        userId: riceUserId,
        actor,
        enforceSameDay: false
      });

      await recalculateUserScores(conn);

      let selectedUserId;
      let selectedUserName;
      let excludedUserId = null;
      let candidateUserIds = [];
      let mode = "AUTO";

      if (manualDishwasherUserId) {
        const [[manualUser]] = await conn.query("SELECT id, name FROM users WHERE id = ?", [manualDishwasherUserId]);
        selectedUserId = manualDishwasherUserId;
        selectedUserName = manualUser.name;
        candidateUserIds = [manualDishwasherUserId];
        mode = "MANUAL";
      } else {
        const selection = await selectDishwasherForDate(logDate, conn, {
          excludeUserIds: cookingUserIds
        });
        selectedUserId = selection.selected.id;
        selectedUserName = selection.selected.name;
        excludedUserId = selection.excludedUserId;
        candidateUserIds = selection.candidates.map((x) => x.id);
      }

      await replaceSingleActionLog(conn, {
        logDate,
        action: "DISHWASH",
        userId: selectedUserId,
        actor,
        enforceSameDay: false
      });

      await upsertDishwashSelection(conn, {
        logDate,
        selectedUserId,
        excludedUserId,
        candidateUserIds,
        mode,
        actor
      });

      await recalculateUserScores(conn);

      return {
        selectedUserName,
        mode
      };
    });

    const modeText = result.mode === "MANUAL" ? "(chọn thủ công)" : "(tự động)";
    return redirectWithMessage(res, redirectPath, `Đã ghi nhận xong. Người rửa bát: ${result.selectedUserName} ${modeText}`, "success");
  } catch (error) {
    return redirectWithMessage(res, redirectPath, error.message, "error");
  }
});

router.post("/dishwash/reassign", async (req, res) => {
  const actor = req.session.username || "admin";
  const logDate = toDateOnly(req.body.logDate || new Date());
  const redirectPath = `/admin?date=${encodeURIComponent(logDate || "")}`;
  const userId = Number(req.body.userId);

  if (!logDate || !userId) {
    return redirectWithMessage(res, redirectPath, "Dữ liệu đổi người rửa bát không hợp lệ.", "error");
  }

  try {
    const result = await withTransaction(async (conn) => {
      await ensureUsersExist(conn, [userId]);

      const [[absenceRow]] = await conn.query(
        "SELECT id FROM absences WHERE absent_date = ? AND user_id = ? LIMIT 1",
        [logDate, userId]
      );
      if (absenceRow) {
        throw new Error("Không thể chọn người đang đi vắng để rửa bát.");
      }

      const cookingToday = await isCookingOnDate(conn, logDate, userId);
      if (cookingToday) {
        throw new Error("Theo rule mới, người đã nấu ăn hôm nay không được rửa bát.");
      }

      await replaceSingleActionLog(conn, {
        logDate,
        action: "DISHWASH",
        userId,
        actor,
        enforceSameDay: false
      });

      await upsertDishwashSelection(conn, {
        logDate,
        selectedUserId: userId,
        excludedUserId: null,
        candidateUserIds: [userId],
        mode: "MANUAL",
        actor
      });

      await recalculateUserScores(conn);

      const [[selectedUser]] = await conn.query("SELECT name FROM users WHERE id = ?", [userId]);
      return selectedUser ? selectedUser.name : "";
    });

    return redirectWithMessage(res, redirectPath, `Đã đổi người rửa bát thành ${result}.`, "success");
  } catch (error) {
    return redirectWithMessage(res, redirectPath, error.message, "error");
  }
});

router.post("/logs/manual", async (req, res) => {
  const actor = req.session.username || "admin";
  const logDate = toDateOnly(req.body.logDate || new Date());
  const action = String(req.body.action || "").toUpperCase();
  const userId = Number(req.body.userId);

  if (!logDate || !VALID_ACTIONS.includes(action) || !userId) {
    return redirectWithMessage(res, "/admin/history", "Dữ liệu nhập bù không hợp lệ.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      await ensureUsersExist(conn, [userId]);
      const editable = await canEditDate(conn, logDate);
      if (!editable) {
        throw new Error("Ngày này đã có dữ liệu và không được sửa vì không phải ngày hiện tại.");
      }

      if (action === "COOKING") {
        const [[existing]] = await conn.query(
          "SELECT id FROM action_logs WHERE log_date = ? AND action = 'COOKING' AND user_id = ?",
          [logDate, userId]
        );

        if (existing) {
          throw new Error("Người này đã có trong danh sách nấu ăn của ngày này.");
        }

        const [insertResult] = await conn.query(
          "INSERT INTO action_logs (log_date, action, user_id, created_by, updated_by) VALUES (?, 'COOKING', ?, ?, ?)",
          [logDate, userId, actor, actor]
        );

        await writeAudit(conn, "action_logs", insertResult.insertId, "CREATE", actor, {
          logDate,
          action,
          userId
        });
      } else {
        await replaceSingleActionLog(conn, {
          logDate,
          action,
          userId,
          actor
        });
      }

      if (action === "DISHWASH") {
        const cookingOnDate = await isCookingOnDate(conn, logDate, userId);
        if (cookingOnDate) {
          throw new Error("Theo rule mới, người đã nấu ăn trong ngày này không được rửa bát.");
        }

        await upsertDishwashSelection(conn, {
          logDate,
          selectedUserId: userId,
          excludedUserId: null,
          candidateUserIds: [userId],
          mode: "MANUAL",
          actor
        });
      }

      await recalculateUserScores(conn);
    });

    return redirectWithMessage(res, "/admin/history", "Đã nhập bù thành công.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/history", error.message, "error");
  }
});

router.get("/users", async (req, res, next) => {
  try {
    const [users] = await pool.query(
      "SELECT id, name, score, last_dishwash_at, is_active, created_at, updated_at FROM users ORDER BY id"
    );
    return res.render("users", { users });
  } catch (error) {
    return next(error);
  }
});

router.post("/users", async (req, res) => {
  const name = String(req.body.name || "").trim();
  const actor = req.session.username || "admin";

  if (!name) {
    return redirectWithMessage(res, "/admin/users", "Tên không được để trống.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      const [result] = await conn.query("INSERT INTO users (name) VALUES (?)", [name]);
      await writeAudit(conn, "users", result.insertId, "CREATE", actor, { name });
    });

    return redirectWithMessage(res, "/admin/users", "Đã thêm người mới.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/users", "Không thể thêm người dùng (có thể bị trùng tên).", "error");
  }
});

router.post("/users/:id/update", async (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.name || "").trim();
  const isActive = req.body.isActive === "1" ? 1 : 0;
  const actor = req.session.username || "admin";

  if (!id || !name) {
    return redirectWithMessage(res, "/admin/users", "Dữ liệu cập nhật người dùng không hợp lệ.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      const [[before]] = await conn.query("SELECT id, name, is_active FROM users WHERE id = ?", [id]);
      if (!before) {
        throw new Error("Không tìm thấy người dùng.");
      }

      await conn.query("UPDATE users SET name = ?, is_active = ? WHERE id = ?", [name, isActive, id]);
      await writeAudit(conn, "users", id, "UPDATE", actor, {
        before,
        after: { id, name, is_active: isActive }
      });
    });

    return redirectWithMessage(res, "/admin/users", "Đã cập nhật người dùng.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/users", error.message || "Không thể cập nhật người dùng.", "error");
  }
});

router.post("/users/:id/delete", async (req, res) => {
  const id = Number(req.params.id);
  const actor = req.session.username || "admin";

  if (!id) {
    return redirectWithMessage(res, "/admin/users", "ID người dùng không hợp lệ.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      const [[existing]] = await conn.query("SELECT id, name FROM users WHERE id = ?", [id]);
      if (!existing) {
        throw new Error("Người dùng không tồn tại.");
      }

      const [[deps]] = await conn.query(
        `
        SELECT
          (SELECT COUNT(*) FROM action_logs WHERE user_id = ?) AS logs_count,
          (SELECT COUNT(*) FROM absences WHERE user_id = ?) AS abs_count,
          (SELECT COUNT(*) FROM dishwash_selections WHERE selected_user_id = ? OR excluded_user_id = ?) AS sel_count
        `,
        [id, id, id, id]
      );

      const hasDependency = Number(deps.logs_count) + Number(deps.abs_count) + Number(deps.sel_count) > 0;

      if (hasDependency) {
        await conn.query("UPDATE users SET is_active = 0 WHERE id = ?", [id]);
      } else {
        await conn.query("DELETE FROM users WHERE id = ?", [id]);
      }

      await writeAudit(conn, "users", id, "DELETE", actor, {
        mode: hasDependency ? "soft" : "hard",
        name: existing.name
      });

      await recalculateUserScores(conn);
    });

    return redirectWithMessage(res, "/admin/users", "Đã xóa (hoặc vô hiệu hóa) người dùng.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/users", error.message || "Không thể xóa người dùng.", "error");
  }
});

router.get("/weights", async (req, res, next) => {
  try {
    const [weights] = await pool.query("SELECT action, points, updated_at FROM weights ORDER BY action");
    return res.render("weights", { weights });
  } catch (error) {
    return next(error);
  }
});

router.post("/weights", async (req, res) => {
  const actor = req.session.username || "admin";
  const cooking = Number(req.body.COOKING);
  const rice = Number(req.body.RICE);
  const dishwash = Number(req.body.DISHWASH);

  if ([cooking, rice, dishwash].some((v) => Number.isNaN(v) || v < 0)) {
    return redirectWithMessage(res, "/admin/weights", "Trọng số phải là số dương hoặc bằng 0.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      await conn.query("UPDATE weights SET points = ? WHERE action = 'COOKING'", [cooking]);
      await conn.query("UPDATE weights SET points = ? WHERE action = 'RICE'", [rice]);
      await conn.query("UPDATE weights SET points = ? WHERE action = 'DISHWASH'", [dishwash]);

      await writeAudit(conn, "weights", null, "UPDATE", actor, {
        COOKING: cooking,
        RICE: rice,
        DISHWASH: dishwash
      });

      await recalculateUserScores(conn);
    });

    return redirectWithMessage(res, "/admin/weights", "Đã cập nhật trọng số điểm.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/weights", "Không thể cập nhật trọng số.", "error");
  }
});

router.get("/history", async (req, res, next) => {
  try {
    const [logs] = await pool.query(
      `
      SELECT l.id, DATE_FORMAT(l.log_date, '%Y-%m-%d') AS log_date, l.action, l.user_id, u.name AS user_name, l.created_by, l.updated_by, l.created_at, l.updated_at
      FROM action_logs l
      JOIN users u ON u.id = l.user_id
      ORDER BY l.log_date DESC, l.id DESC
      LIMIT 300
      `
    );

    const [auditLogs] = await pool.query(
      `
      SELECT id, entity_type, entity_id, operation, changed_by, detail_json, created_at
      FROM audit_logs
      ORDER BY id DESC
      LIMIT 300
      `
    );

    const [users] = await pool.query("SELECT id, name, is_active FROM users WHERE is_active = 1 ORDER BY name");

    return res.render("history", {
      logs,
      auditLogs,
      users,
      today: todayDateOnly()
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/logs/:id/update", async (req, res) => {
  const id = Number(req.params.id);
  const newUserId = Number(req.body.userId);
  const actor = req.session.username || "admin";

  if (!id || !newUserId) {
    return redirectWithMessage(res, "/admin/history", "Dữ liệu sửa bản ghi không hợp lệ.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      await ensureUsersExist(conn, [newUserId]);

      const [[existing]] = await conn.query(
        "SELECT id, DATE_FORMAT(log_date, '%Y-%m-%d') AS log_date, action, user_id FROM action_logs WHERE id = ?",
        [id]
      );

      if (!existing) {
        throw new Error("Không tìm thấy bản ghi cần sửa.");
      }

      if (existing.log_date !== todayDateOnly()) {
        throw new Error("Chỉ được sửa bản ghi trong ngày hôm đó.");
      }

      const [[duplicate]] = await conn.query(
        "SELECT id FROM action_logs WHERE log_date = ? AND action = ? AND user_id = ? AND id <> ?",
        [existing.log_date, existing.action, newUserId, id]
      );
      if (duplicate) {
        throw new Error("Người này đã tồn tại trong hành động của ngày này.");
      }

      await conn.query("UPDATE action_logs SET user_id = ?, updated_by = ? WHERE id = ?", [newUserId, actor, id]);

      if (existing.action === "DISHWASH") {
        const cookingOnDate = await isCookingOnDate(conn, existing.log_date, newUserId);
        if (cookingOnDate) {
          throw new Error("Theo rule mới, người đã nấu ăn hôm đó không được rửa bát.");
        }

        await upsertDishwashSelection(conn, {
          logDate: existing.log_date,
          selectedUserId: newUserId,
          excludedUserId: null,
          candidateUserIds: [newUserId],
          mode: "MANUAL",
          actor
        });
      }

      await writeAudit(conn, "action_logs", id, "UPDATE", actor, {
        before: existing,
        after: {
          ...existing,
          user_id: newUserId
        }
      });

      await recalculateUserScores(conn);
    });

    return redirectWithMessage(res, "/admin/history", "Đã cập nhật bản ghi.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/history", error.message, "error");
  }
});

router.post("/logs/:id/delete", async (req, res) => {
  const id = Number(req.params.id);
  const actor = req.session.username || "admin";

  if (!id) {
    return redirectWithMessage(res, "/admin/history", "ID bản ghi không hợp lệ.", "error");
  }

  try {
    await withTransaction(async (conn) => {
      const [[existing]] = await conn.query(
        "SELECT id, DATE_FORMAT(log_date, '%Y-%m-%d') AS log_date, action, user_id FROM action_logs WHERE id = ?",
        [id]
      );

      if (!existing) {
        throw new Error("Không tìm thấy bản ghi cần xóa.");
      }

      if (existing.log_date !== todayDateOnly()) {
        throw new Error("Chỉ được sửa/xóa bản ghi trong ngày hôm đó.");
      }

      await conn.query("DELETE FROM action_logs WHERE id = ?", [id]);

      if (existing.action === "DISHWASH") {
        await conn.query("DELETE FROM dishwash_selections WHERE log_date = ?", [existing.log_date]);
      }

      await writeAudit(conn, "action_logs", id, "DELETE", actor, existing);
      await recalculateUserScores(conn);
    });

    return redirectWithMessage(res, "/admin/history", "Đã xóa bản ghi.", "success");
  } catch (error) {
    return redirectWithMessage(res, "/admin/history", error.message, "error");
  }
});

module.exports = router;
