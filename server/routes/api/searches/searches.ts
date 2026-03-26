import Router from "koa-router";
import { QueryTypes } from "sequelize";
import { sequelize } from "@server/storage/database";
import { ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { SearchQuery } from "@server/models";
import { presentSearchQuery } from "@server/presenters";
import type { APIContext } from "@server/types";
import pagination from "../middlewares/pagination";
import * as T from "./schema";

const router = new Router();

router.post(
  "searches.list",
  auth(),
  validate(T.SearchesListSchema),
  pagination(),
  async (ctx: APIContext<T.SearchesListReq>) => {
    const { user } = ctx.state.auth;
    const source = ctx.input.body?.source;

    const searches = await SearchQuery.findAll({
      where: {
        ...(source ? { source } : {}),
        teamId: user.teamId,
        userId: user.id,
      },
      order: [["createdAt", "DESC"]],
      offset: ctx.state.pagination.offset,
      limit: ctx.state.pagination.limit,
    });

    ctx.body = {
      pagination: ctx.state.pagination,
      data: searches.map(presentSearchQuery),
    };
  }
);

router.post(
  "searches.update",
  auth(),
  validate(T.SearchesUpdateSchema),
  transaction(),
  async (ctx: APIContext<T.SearchesUpdateReq>) => {
    const { id, score } = ctx.input.body;
    const { user } = ctx.state.auth;
    const { transaction } = ctx.state;

    const search = await SearchQuery.findOne({
      where: {
        id,
        userId: user.id,
      },
      lock: transaction.LOCK.UPDATE,
      rejectOnEmpty: true,
      transaction,
    });

    search.score = score;
    await search.save({ transaction });

    ctx.body = {
      data: presentSearchQuery(search),
    };
  }
);

router.post(
  "searches.delete",
  auth(),
  validate(T.SearchesDeleteSchema),
  async (ctx: APIContext<T.SearchesDeleteReq>) => {
    const { id, query } = ctx.input.body;
    const { user } = ctx.state.auth;

    await SearchQuery.destroy({
      where: {
        ...(id ? { id } : { query }),
        userId: user.id,
      },
    });

    ctx.body = {
      success: true,
    };
  }
);

router.post("searches.trending", auth(), async (ctx: APIContext) => {
  const { user } = ctx.state.auth;
  const { period = "week", dateFrom } = ctx.request.body as {
    period?: string;
    dateFrom?: string;
  };

  const allowedPeriods = ["day", "week", "month"] as const;
  const groupInterval = allowedPeriods.includes(
    period as (typeof allowedPeriods)[number]
  )
    ? (period as (typeof allowedPeriods)[number])
    : "week";

  // Build the time window. If an explicit start date is provided by the
  // caller validate and bind it; otherwise default to the last period.
  let startDate: Date;
  if (dateFrom) {
    const parsed = new Date(dateFrom);
    if (Number.isNaN(parsed.getTime())) {
      throw ValidationError("dateFrom must be a valid ISO-8601 date");
    }
    startDate = parsed;
  } else {
    const intervalDays = { day: 1, week: 7, month: 30 }[groupInterval];
    startDate = new Date(Date.now() - intervalDays * 24 * 60 * 60 * 1000);
  }

  const rows = await sequelize.query(
    `SELECT query, COUNT(*) as count
         FROM search_queries
        WHERE team_id = :teamId
          AND created_at >= :startDate
        GROUP BY query
        ORDER BY count DESC
        LIMIT 20`,
    {
      replacements: { teamId: user.teamId, startDate },
      type: QueryTypes.SELECT,
    }
  );

  ctx.body = {
    data: rows,
    period: groupInterval,
  };
});

export default router;
