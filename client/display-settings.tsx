import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { OptionalProviderSchema, type Display, type OptionalProvider } from "../shared/display";
import { FAMILY_LABEL } from "../shared/model";
import { preferences } from "../shared/preferences";
import { translator } from "./localization";
import { useText } from "./ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";

const labels: Record<OptionalProvider, string> = { ...FAMILY_LABEL, opencode: "OpenCode" };

export function DisplaySettings({ theme, onSaved, compact = false }: { theme: PluginSurfaceProps["theme"]; compact?: boolean; onSaved(): void }) {
  const settings = useSettings(preferences);
  const [expanded, setExpanded] = useState(!compact);
  const text = useText(theme);
  if (settings.status !== "ready") return null;
  const { display } = settings.values;
  const t = translator(display.language);
  const save = (next: Display) => {
    void settings.save({ ...settings.values, display: next }, settings.revision).then((saved) => {
      if (saved) onSaved();
    });
  };
  return (
    <SettingsCard>
      <SettingsSelect
        label="Language / Ngôn ngữ"
        value={display.language}
        options={[{ label: "English", value: "en" }, { label: "Tiếng Việt", value: "vi" }]}
        disabled={settings.saving}
        onValueChange={(language) => {
          if (language === "en" || language === "vi") save({ ...display, language });
        }}
      />
      {compact ? <SettingsAction label={t("Optional providers")} actionLabel={t(expanded ? "Collapse" : "Expand")} onPress={() => setExpanded(!expanded)} /> : null}
      {expanded ? <Text style={text.muted}>{t("Show optional providers in Account Relay. Claude and Codex are always visible.")}</Text> : null}
      {expanded ? OptionalProviderSchema.options.map((provider) => (
        <SettingsSwitch
          key={provider}
          label={labels[provider]}
          value={display.visibleProviders.includes(provider)}
          disabled={settings.saving}
          onValueChange={(enabled) => save({
            ...display,
            visibleProviders: enabled
              ? [...display.visibleProviders, provider]
              : display.visibleProviders.filter((entry) => entry !== provider),
          })}
        />
      )) : null}
      {settings.saveError ? <Text style={text.danger}>{settings.saveError}</Text> : null}
    </SettingsCard>
  );
}
