import crypto from "node:crypto";
import { t } from "i18next";
import { unparsed as unparsedSymbol } from "koa-body";
import Router from "koa-router";
import escapeRegExp from "lodash/escapeRegExp";
import queryString from "query-string";
import { z } from "zod";
import { IntegrationService, IntegrationType } from "@shared/types";
import parseDocumentSlug from "@shared/utils/parseDocumentSlug";
import {
  AuthenticationError,
  InvalidRequestError,
  ValidationError,
} from "@server/errors";
import Logger from "@server/logging/Logger";
import validate from "@server/middlewares/validate";
import {
  UserAuthentication,
  Document,
  User,
  Team,
  SearchQuery,
  Integration,
  IntegrationAuthentication,
  AuthenticationProvider,
  Comment,
} from "@server/models";
import SearchProviderManager from "@server/utils/SearchProviderManager";
import { can } from "@server/policies";
import type { APIContext } from "@server/types";
import { safeEqual } from "@server/utils/crypto";
import { opts } from "@server/utils/i18n";
import env from "../env";
import { presentMessageAttachment } from "../presenters/messageAttachment";
import { presentUserNotLinkedBlocks } from "../presenters/userNotLinkedBlocks";
import * as Slack from "../slack";
import * as T from "./schema";

const router = new Router();

// triggered by a user posting a getoutline.com link in Slack
router.post(
  "hooks.unfurl",
  validate(T.HooksUnfurlSchema),
  async (ctx: APIContext<T.HooksUnfurlReq>) => {
    // See URL verification handshake documentation on this page:
    // https://api.slack.com/apis/connections/events-api
    if ("challenge" in ctx.input.body) {
      ctx.body = {
        challenge: ctx.input.body.challenge,
      };
      return;
    }

    const { token, team_id, event } = ctx.input.body;
    verifySlackRequest(ctx, token);

    const user = await findUserForRequest(team_id, event.user);
    if (!user) {
      Logger.debug("plugins", "No user found for Slack user ID", {
        providerId: event.user,
      });
      return;
    }

    const auth = await IntegrationAuthentication.findOne({
      where: {
        service: IntegrationService.Slack,
        teamId: user.teamId,
      },
    });

    if (!auth) {
      Logger.debug(
        "plugins",
        "No Slack integration authentication found for team",
        {
          teamId: user.teamId,
        }
      );
      return;
    }
    // get content for unfurled links
    const unfurls: Record<
      string,
      { title: string; text: string; color?: string | undefined }
    > = {};

    for (const link of event.links) {
      const documentId = parseDocumentSlug(link.url);
      if (documentId) {
        const doc = await Document.findByPk(documentId, { userId: user.id });

        if (doc && can(user, "read", doc)) {
          const commentId = queryString.parse(
            link.url.split("?")[1]
          )?.commentId;

          if (commentId) {
            const comment = await Comment.findByPk(commentId as string);
            if (!comment || comment.documentId !== doc.id) {
              continue;
            }

            unfurls[link.url] = {
              title: t(`Comment by {{ author }} on "{{ title }}"`, {
                author: comment.createdBy.name,
                title: doc.title,
                ...opts(user),
              }),
              text: comment.toPlainText(),
            };
          } else {
            unfurls[link.url] = {
              title: doc.title,
              text: doc.getSummary(),
              color: doc.collection?.color ?? undefined,
            };
          }
        }
      }
    }

    await Slack.post("chat.unfurl", {
      token: auth.token,
      channel: event.channel,
      ts: event.message_ts,
      unfurls,
    });

    ctx.body = {
      success: true,
    };
  }
);

// triggered by interactions with actions, dialogs, message buttons in Slack
router.post(
  "hooks.interactive",
  validate(T.HooksInteractiveSchema),
  async (ctx: APIContext<T.HooksInteractiveReq>) => {
    const { payload } = ctx.input.body;
    let callback_id, token, slackTeamId, slackUserId;

    try {
      // https://api.slack.com/interactivity/handling#payloads
      const data = JSON.parse(payload);

      const parsed = z
        .object({
          type: z.string(),
          callback_id: z.string(),
          token: z.string(),
          team: z.object({ id: z.string() }),
          user: z.object({ id: z.string() }),
        })
        .parse(data);

      callback_id = parsed.callback_id;
      token = parsed.token;
      slackTeamId = parsed.team.id;
      slackUserId = parsed.user.id;
    } catch (err) {
      Logger.error("Failed to parse Slack interactive payload", err, {
        payload,
      });
      throw ValidationError("Invalid payload");
    }

    verifySlackRequest(ctx, token);

    // Resolve the Slack user to an Outline user and verify they can read the
    // requested document. The global verification token proves the request
    // came from Slack, but not which workspace or which user is asking –
    // without this check any Slack workspace could exfiltrate document
    // summaries from any tenant by guessing UUIDs.
    const user = await findUserForRequest(slackTeamId, slackUserId);
    if (!user) {
      const team = await findTeamForRequest(slackTeamId);
      ctx.body = {
        response_type: "ephemeral",
        replace_original: false,
        blocks: presentUserNotLinkedBlocks(team),
      };
      return;
    }

    const document = await Document.scope("withCollection").findOne({
      where: {
        id: callback_id,
        teamId: user.teamId,
      },
    });

    if (!document || !can(user, "read", document)) {
      throw InvalidRequestError("Invalid callback_id");
    }

    const team = await Team.findByPk(document.teamId, { rejectOnEmpty: true });

    // respond with a public message that will be posted in the original channel
    ctx.body = {
      response_type: "in_channel",
      replace_original: false,
      attachments: [
        presentMessageAttachment(
          document,
          team,
          document.collection,
          document.getSummary()
        ),
      ],
    };
  }
);

// triggered by the /outline command in Slack
router.post(
  "hooks.slack",
  validate(T.HooksSlackCommandSchema),
  async (ctx: APIContext<T.HooksSlackCommandReq>) => {
    const { token, team_id, user_id, text } = ctx.input.body;
    verifySlackRequest(ctx, token);

    const user = await findUserForRequest(team_id, user_id);

    // Handle "help" command or no input
    if (text.trim() === "help" || !text.trim()) {
      ctx.body = {
        response_type: "ephemeral",
        text: t("How to use {{ command }}", {
          command: "/outline",
          ...opts(user),
        }),
        attachments: [
          {
            text: t(
              "To search your workspace use {{ command }}. \nType {{ command2 }} help to display this help text.",
              {
                command: `/outline keyword`,
                command2: `/outline`,
                ...opts(user),
              }
            ),
          },
        ],
      };
      return;
    }

    const options = {
      query: text,
      limit: 5,
    };

    if (!user) {
      const team = await findTeamForRequest(team_id);

      ctx.body = {
        response_type: "ephemeral",
        blocks: presentUserNotLinkedBlocks(team),
      };
      return;
    }

    const { results, total } =
      await SearchProviderManager.getProvider().searchForUser(user, options);

    await SearchQuery.create({
      userId: user ? user.id : null,
      teamId: user.teamId,
      source: "slack",
      query: text,
      results: total,
    });

    // Map search results to the format expected by the Slack API
    if (results.length) {
      const attachments = [];

      for (const result of results) {
        const queryIsInTitle = !!result.document.title
          .toLowerCase()
          .match(escapeRegExp(text.toLowerCase()));
        attachments.push(
          presentMessageAttachment(
            result.document,
            user.team,
            result.document.collection,
            queryIsInTitle ? undefined : result.context,
            env.SLACK_MESSAGE_ACTIONS
              ? [
                  {
                    name: "post",
                    text: t("Post to Channel", opts(user)),
                    type: "button",
                    value: result.document.id,
                  },
                ]
              : undefined
          )
        );
      }

      ctx.body = {
        text: t(`This is what we found for "{{ term }}"`, {
          ...opts(user),
          term: text,
        }),
        attachments,
      };
    } else {
      ctx.body = {
        text: t(`No results for "{{ term }}"`, {
          ...opts(user),
          term: text,
        }),
      };
    }
  }
);

// Reject requests older than this to prevent replay attacks.
const SLACK_SIGNATURE_MAX_AGE_SECONDS = 5 * 60;

/**
 * Verifies that an incoming request was signed by Slack using HMAC-SHA256
 * over the raw request body. This is the recommended replacement for the
 * deprecated verification token.
 * See: https://api.slack.com/authentication/verifying-requests-from-slack
 *
 * @param ctx the API context containing headers and the unparsed body.
 * @throws AuthenticationError when the signature is missing, stale, or invalid.
 */
function verifySlackSignature(ctx: APIContext) {
  if (!env.SLACK_SIGNING_SECRET) {
    throw AuthenticationError(
      "SLACK_SIGNING_SECRET is not present in environment"
    );
  }

  const signature = ctx.request.get("X-Slack-Signature");
  const timestamp = ctx.request.get("X-Slack-Request-Timestamp");
  if (!signature || !timestamp) {
    throw AuthenticationError("Missing Slack signature headers");
  }

  // Reject stale requests to prevent replay.
  const ts = Number.parseInt(timestamp, 10);
  if (
    !Number.isFinite(ts) ||
    Math.abs(Math.floor(Date.now() / 1000) - ts) >
      SLACK_SIGNATURE_MAX_AGE_SECONDS
  ) {
    throw AuthenticationError("Slack request timestamp is stale");
  }

  // koa-body exposes the raw request bytes under the unparsed symbol when
  // includeUnparsed is enabled on the body parser.
  const rawBody =
    (ctx.request.body as Record<symbol, string> | undefined)?.[
      unparsedSymbol
    ] ?? "";

  const basestring = `v0:${timestamp}:${rawBody}`;
  const expected =
    "v0=" +
    crypto
      .createHmac("sha256", env.SLACK_SIGNING_SECRET)
      .update(basestring)
      .digest("hex");

  if (!safeEqual(expected, signature)) {
    throw AuthenticationError("Invalid Slack signature");
  }
}

/**
 * Verifies the legacy Slack verification token. Retained as a fallback for
 * installations that have not yet migrated to SLACK_SIGNING_SECRET.
 *
 * @deprecated Slack deprecated verification tokens in 2018. This shared
 * secret is transmitted in the request body on every call, so a single leak
 * (via logs, middleboxes, or a compromised endpoint) allows full
 * impersonation of Slack. Configure SLACK_SIGNING_SECRET instead.
 *
 * @param token the verification token from the request payload.
 * @throws AuthenticationError when the token is missing or invalid.
 */
function verifySlackLegacyToken(token: string) {
  if (!env.SLACK_VERIFICATION_TOKEN) {
    throw AuthenticationError(
      "Neither SLACK_SIGNING_SECRET nor SLACK_VERIFICATION_TOKEN is present in environment"
    );
  }

  if (!safeEqual(env.SLACK_VERIFICATION_TOKEN, token)) {
    throw AuthenticationError("Invalid token");
  }
}

/**
 * Verifies that an incoming webhook request originates from Slack. Prefers
 * HMAC request signing (SLACK_SIGNING_SECRET) and falls back to the legacy
 * verification token only when the signing secret is not configured.
 *
 * @param ctx the API context.
 * @param token the legacy verification token from the payload.
 * @throws AuthenticationError when verification fails.
 */
function verifySlackRequest(ctx: APIContext, token: string) {
  if (env.SLACK_SIGNING_SECRET) {
    verifySlackSignature(ctx);
  } else {
    verifySlackLegacyToken(token);
  }
}

/**
 * Find a matching team for the given Slack team ID
 *
 * @param serviceTeamId The Slack team ID
 * @returns A promise resolving to a matching team, if found
 */
async function findTeamForRequest(
  serviceTeamId: string
): Promise<Team | undefined> {
  const authenticationProvider = await AuthenticationProvider.findOne({
    where: {
      name: "slack",
      providerId: serviceTeamId,
    },
    include: [
      {
        required: true,
        model: Team,
        as: "team",
      },
    ],
  });

  if (authenticationProvider) {
    return authenticationProvider.team;
  }

  const integration = await Integration.findOne({
    where: {
      service: IntegrationService.Slack,
      type: IntegrationType.LinkedAccount,
      settings: {
        slack: {
          serviceTeamId,
        },
      },
    },
    include: [
      {
        model: Team,
        as: "team",
        required: true,
      },
    ],
  });

  if (integration) {
    return integration.team;
  }

  return;
}

/**
 * Find a matching user for the given Slack team and user ID
 *
 * @param serviceTeamId The Slack team ID
 * @param serviceUserId The Slack user ID
 * @returns A promise resolving to a matching user, if found
 */
async function findUserForRequest(
  serviceTeamId: string,
  serviceUserId: string
): Promise<User | undefined> {
  // Prefer explicit linked account
  const integration = await Integration.findOne({
    where: {
      service: IntegrationService.Slack,
      type: IntegrationType.LinkedAccount,
      settings: {
        slack: {
          serviceTeamId,
          serviceUserId,
        },
      },
    },
    include: [
      {
        model: User,
        as: "user",
        required: true,
      },
      {
        model: Team,
        as: "team",
        required: true,
      },
    ],
    order: [["createdAt", "DESC"]],
  });

  if (integration) {
    integration.user.team = integration.team;
    return integration.user;
  }

  // Fallback to authentication provider if the user has Slack sign-in
  const user = await User.findOne({
    include: [
      {
        where: {
          providerId: serviceUserId,
        },
        order: [["createdAt", "DESC"]],
        model: UserAuthentication,
        as: "authentications",
        required: true,
      },
      {
        model: Team,
        as: "team",
        required: true,
      },
    ],
  });

  if (user) {
    return user;
  }

  return;
}

export default router;
