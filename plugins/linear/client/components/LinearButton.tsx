import * as React from "react";
import { useTranslation } from "react-i18next";
import Button, { type Props } from "~/components/Button";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import { createOAuthStateNonce, setOAuthStateCookie } from "~/utils/oauthState";
import { redirectTo } from "~/utils/urls";
import { LinearUtils } from "../../shared/LinearUtils";

export function LinearConnectButton(props: Props<HTMLButtonElement>) {
  const { t } = useTranslation();
  const team = useCurrentTeam();

  return (
    <Button
      onClick={() => {
        const nonce = createOAuthStateNonce();
        const state = JSON.stringify({ teamId: team.id, nonce });
        setOAuthStateCookie("linear", state);
        redirectTo(LinearUtils.authUrl({ state: { teamId: team.id, nonce } }));
      }}
      neutral
      {...props}
    >
      {t("Connect")}
    </Button>
  );
}
