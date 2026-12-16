import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { Text, View } from "react-native";
import { formatResetIn } from "../shared/format";
import { FAMILY_LABEL } from "../shared/model";
import type { SwitchRow } from "../shared/timeline";
import { translator, useTranslator, type Translator } from "./localization";

function cause(row: SwitchRow, t: Translator): string | null {
  const reset = formatResetIn(row.resetsAt);
  const from = row.from ?? t("The previous account");
  switch (row.reason) {
    case "limit":
      return t("{from} hit its usage limit{reset}.", { from, reset: reset ? t(" (resets {reset})", { reset }) : "" });
    case "signed_out":
      return t("{from} is signed out — sign it in again from Accounts.", { from });
    case "removed":
      return t("{from} was removed.", { from });
    case "disabled":
      return t("{from} was disabled for now.", { from });
    case "enabled":
      return t("{account} is enabled again.", { account: row.to });
    case "default":
      return t("The default account changed.");
    case "room":
      return t("A {provider} subscription account has room again, so this agent leaves {from}, a paid API.", { provider: FAMILY_LABEL[row.family], from });
    case "pacing":
      return t("{from} is close to its 5-hour limit.", { from });
    case "near_limit":
      return t("{from} is nearly at its usage limit.", { from });
    default:
      return null;
  }
}

/** The work went on in a new agent on the other provider (Claude ↔ ChatGPT), or on OpenCode. */
function isFork(row: SwitchRow): boolean {
  return row.toProvider !== null || (row.toFamily !== null && row.toFamily !== row.family);
}

export function describeRow(row: SwitchRow, t: Translator = translator()): string {
  if (isFork(row) && row.continuedIn) {
    const title = row.continuedIn.title;
    const detail = row.detail ? ` ${row.detail}` : "";
    if (row.delivery === "up-to-date") {
      return t("The work is already up to date in “{title}” on {to}; Account Relay sent nothing new.", { title, to: row.to }) + detail;
    }
    if (row.delivery === "found") {
      return t("Account Relay found the existing OpenCode continuation “{title}” but couldn't tell what it has received. Nothing was sent; open that chat to check it against the latest instructions.", { title }) + detail;
    }
    if (row.delivery === "uncertain") {
      return t("Account Relay couldn't confirm its last handoff to “{title}”. Nothing more was sent; open that chat before retrying.", { title }) + detail;
    }
    const reset = formatResetIn(row.resetsAt);
    const lead =
      row.reason === "exhausted"
        ? t("Every {provider} account is at its limit{reset}, so the work", {
            provider: FAMILY_LABEL[row.family],
            reset: reset ? t(" ({account} resets {reset})", { account: row.from ?? t("this one"), reset }) : "",
          })
        : t("The work");
    const destination = row.toProvider ? row.to : (row.toFamily ? FAMILY_LABEL[row.toFamily] : row.to);
    // A fork to the other provider moved to an account; an OpenCode fork has none to name.
    return t("{lead} continues on {destination} in a new agent: “{title}”", { lead, destination, title }) +
      (row.toProvider ? "." : ` (${row.to}).`) + detail;
  }
  if (row.reason === "exhausted") {
    const reset = formatResetIn(row.resetsAt);
    return t("Every {provider} account is at its limit{reset}. Add another account, use a banked reset from the account button, or wait.", {
      provider: FAMILY_LABEL[row.family],
      reset: reset ? t("; {account} resets {reset}", { account: row.from ?? t("this one"), reset }) : "",
    }) + (row.detail ? ` ${row.detail}` : "");
  }
  if (row.outcome === "reset") {
    return t("{account} hit its usage limit, so a banked reset was used.", { account: row.from ?? t("This account") }) +
      ` ${row.detail ?? t("Limits reset.")}${row.continued ? t(" Carrying on.") : ""}`;
  }
  const why = cause(row, t);
  const lead = why ? `${why} ` : "";
  switch (row.outcome) {
    case "continued":
      if (row.continuedIn && row.detail) {
        return lead + row.detail + " " + t("This task continues in “{title}” on {account}.", { title: row.continuedIn.title, account: row.to });
      }
      return row.continuedIn
        ? lead + t("ChatGPT conversations can't change accounts, so this task continues in “{title}” on {account}.", { title: row.continuedIn.title, account: row.to })
        : lead + t("Continuing on {account}.", { account: row.to });
    case "stayed":
      return lead + t("This conversation stays on {account}.", { account: row.from ?? t("its account") }) + (row.detail ? ` ${row.detail}` : "");
    case "pending":
      return lead + t("Moves to {account} when its session next starts.", { account: row.to }) + (row.detail ? ` ${row.detail}` : "");
    default: {
      const hidesFrom =
        row.reason === "limit" || row.reason === "signed_out" || row.reason === "disabled" || row.reason === "room" ||
        row.reason === "pacing" ||
        row.reason === "near_limit";
      const from = row.from && !hidesFrom ? t("from {account} ", { account: row.from }) : "";
      const place = row.sameConversation ? t(" in this conversation") : "";
      return lead + t("Switched {from}to {account}{place}{continued}.", {
        from, account: row.to, place, continued: row.continued ? t(" and carried on") : "",
      }) + (row.detail ? ` ${row.detail}` : "");
    }
  }
}

/** Inline note in an agent's timeline when Account Relay moved it to another account. */
export function SwitchRowView({ item, theme }: PluginTimelineItemProps<SwitchRow>) {
  const t = useTranslator();
  const row = item.data;
  const forked = isFork(row);
  const warning =
    !forked && (row.reason === "limit" || row.reason === "signed_out" || row.reason === "exhausted" || row.outcome === "stayed");
  const icon = forked
    ? "GitFork"
    : row.reason === "exhausted" || row.outcome === "stayed"
      ? "CircleAlert"
      : row.outcome === "reset"
          ? "TimerReset"
          : "ArrowRightLeft";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        alignSelf: "flex-start",
        maxWidth: "100%",
      }}
    >
      <Icon name={icon} size={14} color={warning ? theme.colors.statusWarning : theme.colors.foregroundMuted} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, flexShrink: 1 }}>{describeRow(row, t)}</Text>
    </View>
  );
}
