import * as React from "react";
import { useTranslation } from "react-i18next";
import Button, { type Props } from "~/components/Button";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import { createOAuthStateNonce, setOAuthStateCookie } from "~/utils/oauthState";
import { redirectTo } from "~/utils/urls";
import { GitHubUtils } from "../../shared/GitHubUtils";

export function GitHubConnectButton(props: Props<HTMLButtonElement>) {
  const { t } = useTranslation();
  const team = useCurrentTeam();

  return (
    <Button
      onClick={() => {
        const state = `${team.id}:${createOAuthStateNonce()}`;
        setOAuthStateCookie("github", state);
        redirectTo(GitHubUtils.authUrl(state));
      }}
      neutral
      {...props}
    >
      {t("Connect")}
    </Button>
  );
}
