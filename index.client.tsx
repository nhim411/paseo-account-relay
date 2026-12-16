import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AccountsSurface } from "./client/accounts-surface";
import { contributeCommands } from "./client/commands";
import { contributeComposerItem } from "./client/composer-item";
import { contributePills } from "./client/pills";
import { LanguageProvider } from "./client/localization";
import { PreferencesScreen } from "./client/settings-screen";
import { createZeroSubStore, useStore } from "./client/store";
import { SwitchRowView } from "./client/switch-row";
import { SWITCH_ROW_KIND, SWITCH_ROW_VERSION, SwitchRowSchema } from "./shared/timeline";

export default function contribute(client: PluginClientContext) {
  const store = createZeroSubStore(client);
  store.start();

  client.addSurface("accounts", (props) => <AccountsSurface {...props} store={store} />);
  client.addSidebarItem({ id: "accounts", title: "Accounts (Account Relay)", icon: "Users", surface: "accounts" });
  client.addSettingsScreen({
    id: "preferences",
    title: "Account Relay preferences",
    icon: "SlidersHorizontal",
    Component: (props) => (
      <PreferencesScreen {...props} onOpenAccounts={() => client.openSurface("accounts")} onDisplaySaved={() => void store.refresh({ fresh: true })} />
    ),
  });
  client.addTimelineRenderer({
    kind: SWITCH_ROW_KIND,
    version: SWITCH_ROW_VERSION,
    schema: SwitchRowSchema,
    Component: (props) => (
      <LanguageProvider language={useStore(store).state?.display?.language}><SwitchRowView {...props} /></LanguageProvider>
    ),
  });

  const stopCommands = contributeCommands(client, store);
  const control = contributeComposerItem(client, store);
  const stopPills = contributePills(client, store, control.added);

  return () => {
    stopPills();
    control.stop();
    stopCommands();
    store.stop();
  };
}
