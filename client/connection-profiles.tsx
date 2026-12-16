import { useTranslator } from "./localization";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  MAX_CONNECTION_JSON_LENGTH,
  parseConnectionProfiles,
  selectConnectionProfiles,
  type ConnectionProfiles,
} from "../shared/connection-profiles";
import { exportConnections, importConnections, importLegacyConnections, listLegacyConnections } from "../shared/rpc";
import { describe, type ZeroSubStore } from "./store";
import { Button, useText } from "./ui";
import { chooseConnectionFile, connectionFilesAvailable, downloadConnectionFile } from "./web";

type Theme = PluginSurfaceProps["theme"];
type Review = { kind: "export" | "json" | "legacy"; profiles: ConnectionProfiles; fileName?: string };
const actions = { flexDirection: "row", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" } as const;

export function ConnectionProfilesModal({
  mode,
  theme,
  store,
  onClose,
}: {
  mode: "export" | "import";
  theme: Theme;
  store: ZeroSubStore;
  onClose(): void;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const toast = useToast();
  const [json, setJson] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [review, setReview] = useState<Review>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const importing = mode === "import";
  const filesAvailable = connectionFilesAvailable();
  const chosen = review && selectConnectionProfiles(review.profiles, selected);
  const hasSelection = Boolean(chosen?.accounts.length);

  useEffect(() => {
    if (mode !== "export") return;
    let mounted = true;
    void store.rpc(exportConnections, {}).then((profiles) => {
      if (!mounted) return;
      setReview({ kind: "export", profiles });
      setSelected(new Set(profiles.accounts.map(({ id }) => id)));
    }, (failure: unknown) => {
      if (mounted) setError(describe(failure));
    });
    return () => { mounted = false; };
  }, [mode, store]);

  function preview(next: Review) {
    setReview(next);
    setSelected(new Set(next.profiles.accounts.map(({ id }) => id)));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  function formatSelection(profiles: ConnectionProfiles): string {
    const pretty = JSON.stringify(profiles, null, 2);
    if (pretty.length <= MAX_CONNECTION_JSON_LENGTH) return pretty;
    const compact = JSON.stringify(profiles);
    if (compact.length <= MAX_CONNECTION_JSON_LENGTH) return compact;
    throw new Error("The selection is too large. Choose fewer accounts and try again.");
  }

  async function transfer(destination: "import" | "clipboard" | "file") {
    if (!review || !chosen?.accounts.length) return;
    if (destination === "file") {
      downloadConnectionFile(formatSelection(chosen));
      return;
    }
    if (destination === "clipboard") {
      const output = formatSelection(chosen);
      try {
        await copyText(output);
      } catch {
        setManualCopy(output);
        throw new Error("Clipboard access is unavailable. Select and copy the JSON below.");
      }
      setManualCopy("");
      toast.show(t("Selected connection profiles copied."), { variant: "success" });
      return;
    }

    if (review.kind === "legacy") {
      const { added, skipped, reused } = await store.rpc(importLegacyConnections, {
        accountIds: chosen.accounts.map(({ id }) => id),
      });
      toast.show(t("Added {added} profiles. Reused {reused} local sign-ins. Skipped {skipped} unchanged profiles.", { added, reused, skipped }), { variant: "success" });
    } else {
      const { added, skipped } = await store.rpc(importConnections, { json: formatSelection(chosen) });
      toast.show(t("Added {added} connection profiles. Skipped {skipped} already present.", { added, skipped }), { variant: "success" });
    }
    onClose();
    void store.refresh();
  }

  return (
    <Modal title={importing ? t("Import connection profiles") : t("Export connection profiles")} open onOpenChange={(open) => {
      if (!open && !busy) onClose();
    }}>
      <Modal.Content>
        {importing && !review ? (
          <>
            <Text style={text.muted}>{filesAvailable ? t("Choose a JSON file or paste an Account Relay export.") : t("Paste an Account Relay JSON export.")}</Text>
            <TextInput
              accessibilityLabel={t("Connection profiles JSON")}
              value={json}
              onChangeText={setJson}
              editable={!busy}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              maxLength={MAX_CONNECTION_JSON_LENGTH + 1}
              placeholder={t("Paste connection profiles")}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={[text.body, { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 12, minHeight: 100, maxHeight: 160, textAlignVertical: "top" }]}
            />
            <View style={actions}>
              <Button theme={theme} label={t("Close")} disabled={busy} onPress={onClose} />
              <Button theme={theme} label={t("Import from ZeroSub")} disabled={busy} onPress={() => void run(async () => {
                preview({ kind: "legacy", profiles: await store.rpc(listLegacyConnections, {}) });
              })} />
              {filesAvailable ? <Button theme={theme} label={t("Choose JSON file")} disabled={busy} onPress={() => void run(async () => {
                const file = await chooseConnectionFile();
                if (file) preview({ kind: "json", profiles: parseConnectionProfiles(file.json), fileName: file.name });
              })} /> : null}
              <Button theme={theme} label={t("Review pasted JSON")} tone="primary" disabled={busy || !json.trim()} onPress={() => void run(async () => {
                preview({ kind: "json", profiles: parseConnectionProfiles(json) });
              })} />
            </View>
          </>
        ) : null}
        {!importing && !review && !error ? <Text style={text.muted}>{t("Loading connection profiles…")}</Text> : null}
        {review ? (
          <>
            <Text style={text.muted}>
              {review.kind === "legacy"
                ? t("Disable ZeroSub and reload Account Relay before importing to reuse local sign-ins.")
                : importing
                  ? t("Sign in from each new account card on the destination host.")
                  : t("Exports include profile names and exclude sign-in credentials.")}
            </Text>
            {review.fileName ? <Text style={text.body} numberOfLines={1}>{review.fileName}</Text> : null}
            <ProfileSelection theme={theme} profiles={review.profiles} selected={selected} onChange={(next) => {
              setSelected(next);
              setManualCopy("");
              setError(undefined);
            }} disabled={busy} />
            <View style={actions}>
              <Button theme={theme} label={importing ? t("Back") : t("Close")} disabled={busy} onPress={() => {
                if (!importing) return onClose();
                setReview(undefined);
                setError(undefined);
              }} />
              {!importing && filesAvailable ? <Button theme={theme} label={t("Download JSON")} disabled={busy || !hasSelection} onPress={() => void run(() => transfer("file"))} /> : null}
              <Button theme={theme} label={importing ? t("Import selected") : t("Copy JSON")} tone="primary"
                busy={busy} disabled={!hasSelection} onPress={() => void run(() => transfer(importing ? "import" : "clipboard"))} />
            </View>
          </>
        ) : null}
        {error ? <Text accessibilityRole="alert" style={[text.body, { color: theme.colors.statusDanger }]}>{t(error)}</Text> : null}
        {manualCopy ? (
          <ScrollView style={{ maxHeight: 140, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8 }}>
            <Text selectable style={[text.body, { padding: 12 }]}>{manualCopy}</Text>
          </ScrollView>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function ProfileSelection({ theme, profiles, selected, onChange, disabled }: {
  theme: Theme;
  profiles: ConnectionProfiles;
  selected: ReadonlySet<string>;
  onChange(selected: ReadonlySet<string>): void;
  disabled: boolean;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const accounts = profiles.accounts;
  if (!accounts.length) return <Text style={text.muted}>{t("No Claude or Codex subscription profiles found.")}</Text>;
  const allSelected = selected.size === accounts.length;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <Text style={text.muted}>{t("{selected} of {total} selected", { selected: selected.size, total: accounts.length })}</Text>
        <Button theme={theme} label={allSelected ? t("Clear selection") : t("Select all")} size="small" disabled={disabled}
          onPress={() => onChange(new Set(allSelected ? [] : accounts.map(({ id }) => id)))} />
      </View>
      <ScrollView style={{ maxHeight: 240, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8 }}>
        {accounts.map((profile, index) => {
          const checked = selected.has(profile.id);
          const family = profile.family === "claude" ? "Claude" : "Codex";
          const details = profile.disabled ? `${family} · ${t("Disabled")}` : family;
          return (
            <Pressable
              key={profile.id}
              accessibilityRole="checkbox"
              accessibilityLabel={`${profile.label}, ${details}`}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => {
                const next = new Set(selected);
                if (checked) next.delete(profile.id);
                else next.add(profile.id);
                onChange(next);
              }}
              style={({ pressed }) => ({
                flexDirection: "row", alignItems: "center", gap: 10, padding: 10, minHeight: 44,
                borderTopWidth: index > 0 ? 1 : 0, borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
              })}
            >
              <Icon name={checked ? "square-check" : "square"} size={18} color={checked ? theme.colors.accent : theme.colors.foregroundMuted} />
              <View style={{ flex: 1 }}>
                <Text style={text.body} numberOfLines={1}>{profile.label}</Text>
                <Text style={text.muted}>{details}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
