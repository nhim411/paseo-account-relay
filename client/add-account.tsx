import { useTranslator } from "./localization";
import { openExternalUrl, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Modal, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { formatPlan } from "../shared/format";
import { FAMILY_LABEL, onAnthropicApi, type AccountView, type Family, type LoginMethod, type LoginView } from "../shared/model";
import { cancelLogin, importAccount, startLogin, submitLoginCode } from "../shared/rpc";
import { ApiAccountForm } from "./api-account";
import { AzureAccountForm } from "./azure-account";
import { BedrockAccountForm } from "./bedrock-account";
import { useInputStyle } from "./pi-accounts";
import { SessionsSwitch } from "./sessions-switch";
import { describe, useStore, type ZeroSubStore } from "./store";
import { Button, useText } from "./ui";

type Theme = PluginSurfaceProps["theme"];

export function AddAccountModal({
  theme,
  layout,
  host,
  multiHost,
  store,
  family,
  accountId,
  onClose,
}: {
  theme: Theme;
  layout: PluginSurfaceProps["layout"];
  host: PluginSurfaceProps["host"];
  /** The app knows several hosts, so say which one gets the account. */
  multiHost: boolean;
  store: ZeroSubStore;
  family: Family;
  accountId?: string;
  onClose(): void;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const { state } = useStore(store);
  // A browser sign-in finishes by redirecting to `localhost` on the host's computer, so it only
  // works from a browser there, and never on hosts without a desktop (servers, containers).
  // Phones start with a code; the browser stays on offer for someone at the host's computer.
  const mobile = layout.platform === "ios" || layout.platform === "android";
  const hostBrowser = state?.browserSignIn !== false;
  const [method, setMethod] = useState<LoginMethod>(family !== "antigravity" && hostBrowser && !mobile ? "browser" : "code");
  const [loginId, setLoginId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  // A new Claude account can get a proxy of its own first, so the sign-in itself goes through it.
  const askProxy = family === "claude" && !accountId;
  const [proxy, setProxy] = useState("");
  // And it can start on the default sessions folder (see `SessionsSwitch`).
  const [shareSessions, setShareSessions] = useState(false);
  const [proxyDone, setProxyDone] = useState(!askProxy);
  // A new Claude account is a subscription to sign in, an API key or token, a folder that's signed
  // in already, or AWS Bedrock; a new ChatGPT one, a subscription or an Azure OpenAI key. Asked first.
  const askMode = askProxy || (family === "codex" && !accountId);
  const [mode, setMode] = useState<"ask" | "subscription" | "api" | "import" | "bedrock">(askMode ? "ask" : "subscription");
  const [apiAdded, setApiAdded] = useState<string | null>(null);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  // Each start gets a number; only the newest one's answer counts.
  const attempt = useRef(0);
  /** A sign-in was started for the proxy step as it was last left. */
  const started = useRef(false);
  const closed = useRef(false);

  const begin = useCallback(
    async (next: LoginMethod) => {
      const mine = ++attempt.current;
      setStartError(null);
      setLoginId(null);
      try {
        const login = await store.rpc(startLogin, {
          family,
          accountId,
          method: next,
          proxy: askProxy && proxy.trim() ? proxy.trim() : undefined,
          shareSessions: askProxy && shareSessions ? true : undefined,
        });
        // The modal closed (or a newer start replaced this one) before the daemon answered.
        if (closed.current || mine !== attempt.current) {
          void store.rpc(cancelLogin, { loginId: login.id }).catch(() => undefined);
          return;
        }
        setLoginId(login.id);
      } catch (error) {
        if (!closed.current && mine === attempt.current) setStartError(describe(error));
      }
    },
    [store, family, accountId, askProxy, proxy, shareSessions],
  );

  useEffect(() => {
    if (!proxyDone || mode !== "subscription" || started.current) return;
    started.current = true;
    void begin(method);
  }, [proxyDone, mode, begin, method]);

  useEffect(() => store.watchClosely(), [store]);

  const login = state?.logins.find((entry) => entry.id === loginId) ?? null;
  const account = login?.accountId ? state?.accounts.find((entry) => entry.id === login.accountId) : undefined;
  const finished = login ? login.step === "done" || login.step === "failed" || login.step === "canceled" : false;

  const close = useCallback(() => {
    closed.current = true;
    if (loginId && !finished) void store.rpc(cancelLogin, { loginId }).catch(() => undefined);
    onClose();
  }, [loginId, finished, store, onClose]);

  // Claude's flow serves both links at once; ChatGPT and Grok need a fresh flow to switch (Cursor has one link).
  const switchMethod = useCallback(
    (next: LoginMethod) => {
      setMethod(next);
      if (family !== "claude") void begin(next);
    },
    [family, begin],
  );

  // Back to the proxy step: the sign-in started with the old one stops, and starts again after.
  const changeProxy = useCallback(() => {
    // A start still under way is answered for an older attempt, so it's canceled when it comes back.
    attempt.current += 1;
    started.current = false;
    if (loginId && !finished) void store.rpc(cancelLogin, { loginId }).catch(() => undefined);
    setLoginId(null);
    setStartError(null);
    setProxyDone(false);
  }, [loginId, finished, store]);

  const azure = family === "codex";
  const title = accountId
    ? t("Sign in again")
    : mode === "bedrock"
      ? t("Add AWS Bedrock account")
      : mode === "api"
      ? azure
        ? t("Add Azure OpenAI account")
        : t("Add Claude API account")
      : mode === "import"
        ? t("Add a signed-in folder")
        : t("Add {provider} account", { provider: FAMILY_LABEL[family] });
  let body: ReactNode;
  if (mode === "ask") {
    body = (
      <ModeStep
        theme={theme}
        family={azure ? "codex" : "claude"}
        autoSwitch={state?.autoSwitch ?? true}
        paidFallback={state?.paidApiFallback ?? false}
        onSubscription={() => setMode("subscription")}
        onApi={() => setMode("api")}
        onImport={() => setMode("import")}
        onBedrock={() => setMode("bedrock")}
        onCancel={close}
      />
    );
  } else if (mode === "import") {
    const added = imported ? state?.accounts.find((entry) => entry.id === imported) : undefined;
    body = imported ? (
      <>
        <Text style={text.heading}>{t("Account added")}</Text>
        <Text style={text.body}>
          {t("{account} is ready, signed in as it was. Use the account button to select it for an agent.", { account: added ? describeAccount(added) : t("The account") })}
        </Text>
        <Row>
          <Button theme={theme} tone="primary" label={t("Done")} tooltip={t("Close this window")} tooltipAlign="end" onPress={onClose} />
        </Row>
      </>
    ) : (
      <ImportStep theme={theme} store={store} onDone={setImported} onCancel={close} />
    );
  } else if (mode === "api" || mode === "bedrock") {
    const added = apiAdded ? state?.accounts.find((entry) => entry.id === apiAdded) : undefined;
    body = apiAdded ? (
      <>
        <Text style={text.heading}>{t("Account added")}</Text>
        <Text style={text.body}>
          {added?.label ?? "The account"} is ready. Make it the default, or pick it for an agent from the account button in
          the message box;{" "}
          {(azure || mode === "bedrock" || (added?.family === "claude" && onAnthropicApi(added.api?.baseUrl))) && state?.paidApiFallback
            ? `Account Relay moves agents onto it by itself only when every ${azure ? "ChatGPT" : "Claude"} subscription account is out.`
            : "Account Relay never moves agents onto it by itself."}
        </Text>
        {apiWarning ? <Text style={text.warning}>{apiWarning}</Text> : null}
        <Row>
          <Button theme={theme} tone="primary" label={t("Done")} tooltip={t("Close this window")} tooltipAlign="end" onPress={onClose} />
        </Row>
      </>
    ) : mode === "bedrock" ? (
      <BedrockAccountForm
        theme={theme}
        store={store}
        paidFallback={state?.paidApiFallback ?? false}
        onDone={(id, warning) => {
          setApiWarning(warning);
          setApiAdded(id);
        }}
        onCancel={close}
      />
    ) : azure ? (
      <AzureAccountForm
        theme={theme}
        store={store}
        paidFallback={state?.paidApiFallback ?? false}
        onDone={(id, warning) => {
          setApiWarning(warning);
          setApiAdded(id);
        }}
        onCancel={close}
      />
    ) : (
      <ApiAccountForm theme={theme} store={store} onDone={setApiAdded} onCancel={close} />
    );
  } else if (!proxyDone) {
    body = (
      <ProxyStep
        theme={theme}
        proxy={proxy}
        onChange={setProxy}
        shareSessions={shareSessions}
        onShareSessions={setShareSessions}
        onCancel={close}
        onContinue={() => setProxyDone(true)}
      />
    );
  } else if (startError) {
    body = (
      <>
        <Text style={text.danger}>{startError}</Text>
        <Row>
          <Button theme={theme} label={t("Close")} tooltip={t("Close without adding an account")} tooltipAlign="end" onPress={close} />
          {askProxy ? (
            <Button theme={theme} label={t("Change proxy")} tooltip={t("Go back and change the proxy for this account")} tooltipAlign="end" onPress={changeProxy} />
          ) : null}
          <Button
            theme={theme}
            tone="primary"
            icon="RefreshCw"
            label={t("Try again")}
            tooltip={t("Start the sign-in again")}
            tooltipAlign="end"
            onPress={() => void begin(method)}
          />
        </Row>
      </>
    );
  } else if (!login || login.step === "starting") {
    body = <Waiting theme={theme} label={t("Preparing sign-in…")} />;
  } else if (login.step === "waiting") {
    body = (
      <SignInSteps
        theme={theme}
        store={store}
        login={login}
        family={family}
        method={method}
        browserUsable={hostBrowser}
        onSwitch={switchMethod}
      />
    );
  } else if (login.step === "verifying") {
    body = <Waiting theme={theme} label={t("Checking your account…")} />;
  } else if (login.step === "done") {
    const who = account ? describeAccount(account) : t("The account");
    body = (
      <>
        <Text style={text.heading}>{t("You're signed in")}</Text>
        <Text style={text.body}>
          {t("{account} is ready. Use the account button to select it for an agent.", { account: who })}
        </Text>
        <Row>
          <Button theme={theme} tone="primary" label={t("Done")} tooltip={t("Close this window")} tooltipAlign="end" onPress={onClose} />
        </Row>
      </>
    );
  } else {
    body = (
      <>
        <Text style={login.step === "failed" ? text.danger : text.muted}>
          {t(login.message ?? (login.step === "canceled" ? "Sign-in was canceled." : "Sign-in failed."))}
        </Text>
        <Row>
          <Button theme={theme} label={t("Close")} tooltip={t("Close without adding an account")} tooltipAlign="end" onPress={close} />
          <Button
            theme={theme}
            tone="primary"
            icon="RefreshCw"
            label={t("Try again")}
            tooltip={t("Start the sign-in again")}
            tooltipAlign="end"
            onPress={() => void begin(method)}
          />
        </Row>
      </>
    );
  }

  return (
    <Modal title={title} open onOpenChange={(open) => (open ? undefined : close())}>
      <Modal.Content>
        {multiHost && !accountId && login?.step !== "done" ? (
          <Text style={text.small}>{t("Adds the account on {host} only. Other hosts sign in separately.", { host: host.label })}</Text>
        ) : null}
        {body}
      </Modal.Content>
    </Modal>
  );
}

function SignInSteps({
  theme,
  store,
  login,
  family,
  method,
  browserUsable,
  onSwitch,
}: {
  theme: Theme;
  store: ZeroSubStore;
  login: LoginView;
  family: Family;
  method: LoginMethod;
  /** A browser on the host's computer can finish the sign-in, so offer that route too. */
  browserUsable: boolean;
  onSwitch(method: LoginMethod): void;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const toast = useToast();
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  // Claude: the browser link completes by itself; the code link works from any device. Cursor's one
  // link works from any device too: cursor-agent asks Cursor whether it was used.
  const anywhere = family === "cursor";
  const pasteFlow = (family === "claude" || family === "antigravity") && (method === "code" || !login.url) && Boolean(login.codeUrl);
  const link = pasteFlow ? login.codeUrl : login.url ?? login.codeUrl;

  const open = useCallback(() => {
    if (link) void openExternalUrl(link).catch((error: unknown) => toast.error(describe(error)));
  }, [link, toast]);
  const copy = useCallback(
    async (value: string, what: string) => {
      try {
        await copyText(value);
        toast.show(`${what} copied`, { variant: "success" });
      } catch {
        toast.error(t("Couldn't copy. Select the text and copy it yourself."));
      }
    },
    [toast],
  );
  const submit = useCallback(async () => {
    const value = code.trim();
    if (!value) return;
    setSubmitting(true);
    setCodeError(null);
    try {
      await store.rpc(submitLoginCode, { loginId: login.id, code: value });
    } catch (error) {
      setCodeError(describe(error));
    } finally {
      setSubmitting(false);
    }
  }, [code, login.id, store]);

  const inputStyle = useMemo(
    () => ({
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface2,
      borderColor: theme.colors.border,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
    }),
    [theme],
  );

  const service = family === "codex" ? "ChatGPT" : FAMILY_LABEL[family];
  const canSwitch = family !== "antigravity" && browserUsable && !anywhere && (family !== "claude" || (Boolean(login.url) && Boolean(login.codeUrl)));
  return (
    <View style={{ gap: 16 }}>
      <Step theme={theme} number={1} title={t("Open the {service} sign-in page", { service })}>
        <Text style={text.muted}>
          {pasteFlow || login.userCode || anywhere
            ? t("Sign in with the account you want to add. This works on any device, including your phone.")
            : t("Sign in with the account you want to add, using a browser on the host's own computer. It finishes by itself.")}
        </Text>
        <Row start>
          <Button
            theme={theme}
            tone="primary"
            icon="ExternalLink"
            label={t("Open sign-in page")}
            tooltip={t("Open the {service} sign-in page in your browser", { service })}
            tooltipAlign="start"
            disabled={!link}
            onPress={open}
          />
          {link ? (
            <Button
              theme={theme}
              icon="Copy"
              label={t("Copy link")}
              tooltip={t("Copy the sign-in link, for example to open it on another device")}
              tooltipAlign="start"
              onPress={() => void copy(link, "Link")}
            />
          ) : null}
        </Row>
      </Step>

      {login.userCode ? (
        <Step theme={theme} number={2} title={t("Enter this code on that page")}>
          <Text selectable style={text.mono}>
            {login.userCode}
          </Text>
          <Row start>
            <Button
              theme={theme}
              icon="Copy"
              label={t("Copy code")}
              tooltip={t("Copy the code to enter on the sign-in page")}
              tooltipAlign="start"
              onPress={() => void copy(login.userCode ?? "", "Code")}
            />
          </Row>
          {family === "codex" ? (
            <Text style={text.small}>
              {t("If the page says code sign-in is off, turn on device code sign-in in ChatGPT → Settings → Security (or ask your workspace admin), then try again.")}</Text>
          ) : null}
        </Step>
      ) : null}

      {pasteFlow ? (
        <Step theme={theme} number={2} title={t("Paste the code shown after you sign in")}>
          <TextInput
            value={code}
            onChangeText={setCode}
            placeholder={t("Paste code")}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => void submit()}
            style={inputStyle}
            accessibilityLabel={t("Sign-in code")}
          />
          {codeError ? <Text style={text.danger}>{codeError}</Text> : null}
          <Row start>
            <Button
              theme={theme}
              tone="primary"
              label={t("Continue")}
              tooltip={t("Finish signing in with the pasted code")}
              tooltipAlign="start"
              busy={submitting}
              disabled={!code.trim()}
              onPress={() => void submit()}
            />
          </Row>
        </Step>
      ) : (
        <Waiting theme={theme} label={t("Waiting for you to finish signing in…")} />
      )}

      {login.message ? <Text style={text.small}>{t(login.message)}</Text> : null}

      {canSwitch ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => onSwitch(method === "code" ? "browser" : "code")}
          style={{ alignSelf: "flex-start", paddingVertical: 4 }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>
            {method === "code" ? t("At the host's computer? Use its browser instead") : t("On a different device? Use a code instead")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Step({ theme, number, title, children }: { theme: Theme; number: number; title: string; children: ReactNode }) {
  const text = useText(theme);
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>{number}</Text>
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text style={text.strong}>{title}</Text>
        {children}
      </View>
    </View>
  );
}

/** "work (work@acme.com) · Max": an account as the finished steps name it. */
function describeAccount(account: AccountView): string {
  return `${account.label}${account.email && account.email !== account.label ? ` (${account.email})` : ""}${
    account.plan ? ` · ${formatPlan(account.plan)}` : ""
  }`;
}

/**
 * How a new account connects: a Claude one, a subscription to sign in, an API key or token, a
 * folder that's signed in already, or AWS Bedrock; a ChatGPT one, a subscription to sign in or an
 * Azure OpenAI key.
 */
function ModeStep({
  theme,
  family,
  autoSwitch,
  paidFallback,
  onSubscription,
  onApi,
  onImport,
  onBedrock,
  onCancel,
}: {
  theme: Theme;
  family: "claude" | "codex";
  /** Agents move off an account at its limit by themselves only with automatic switching on. */
  autoSwitch: boolean;
  /** Paid API accounts may take work over by themselves once every subscription is out. */
  paidFallback: boolean;
  onSubscription(): void;
  onApi(): void;
  onImport(): void;
  /** Offered for Claude only. */
  onBedrock(): void;
  onCancel(): void;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const claude = family === "claude";
  return (
    <View style={{ gap: 12 }}>
      <Text style={text.strong}>{t("How does this account connect?")}</Text>
      <Choice
        theme={theme}
        title={claude ? t("Claude subscription") : t("ChatGPT subscription")}
        detail={`Sign in with a ${claude ? "Claude Pro or Max" : "ChatGPT Plus, Pro, Team or Business"} account. Usage limits are tracked${
          autoSwitch
            ? " and agents move between accounts automatically."
            : "; turn on automatic switching to have agents move between accounts by themselves."
        }`}
        onPress={onSubscription}
      />
      {claude ? (
        <>
          <Choice
            theme={theme}
            title={t("API key or token")}
            detail={`An Anthropic API key, or a key for another endpoint via its base URL. Billed per use; ${
              paidFallback
                ? "one on Anthropic's own API is used by itself only when every Claude subscription account is out, or when you choose it; one for another endpoint only when you choose it."
                : "used only when you choose it."
            }`}
            onPress={onApi}
          />
          <Choice
            theme={theme}
            title={t("A folder that's signed in already")}
            detail={t("A Claude Code folder (its CLAUDE_CONFIG_DIR) signed in with a subscription: one you set up yourself, or one kept when you removed its account here. No sign-in; it stays where it is.")}
            onPress={onImport}
          />
          <Choice
            theme={theme}
            title="AWS Bedrock"
            detail={`Claude Code on Amazon Bedrock in your AWS account, with the host's own AWS credentials, a profile or an access key. Billed per token; ${
              paidFallback ? "used by itself only when every Claude subscription account is out, or when you choose it." : "used only when you choose it."
            }`}
            onPress={onBedrock}
          />
        </>
      ) : (
        <Choice
          theme={theme}
          title={t("Azure OpenAI (API key)")}
          detail={`Codex on your Azure OpenAI resource, with its endpoint and key. Billed per token; ${
            paidFallback ? "used by itself only when every ChatGPT subscription account is out, or when you choose it." : "used only when you choose it."
          }`}
          onPress={onApi}
        />
      )}
      <Row>
        <Button theme={theme} label={t("Cancel")} tooltip={t("Close without adding an account")} tooltipAlign="end" onPress={onCancel} />
      </Row>
    </View>
  );
}

function Choice({ theme, title, detail, onPress }: { theme: Theme; title: string; detail: string; onPress(): void }) {
  const text = useText(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{ gap: 4, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}
    >
      <Text style={text.strong}>{title}</Text>
      <Text style={text.small}>{detail}</Text>
    </Pressable>
  );
}

/** Adds a folder Claude Code is signed in with already, where it is. */
function ImportStep({ theme, store, onDone, onCancel }: { theme: Theme; store: ZeroSubStore; onDone(accountId: string): void; onCancel(): void }) {
  const t = useTranslator();
  const text = useText(theme);
  const inputStyle = useInputStyle(theme);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = useCallback(async () => {
    if (!path.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await store.rpc(importAccount, { path: path.trim() });
      await store.refresh();
      onDone(result.accountId);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }, [path, store, onDone]);
  return (
    <View style={{ gap: 12 }}>
      <Text style={text.strong}>{t("Folder on this host")}</Text>
      <Text style={text.muted}>
        {t("Enter the exact CLAUDE_CONFIG_DIR that Claude Code already uses for this account.")}
      </Text>
      <TextInput
        value={path}
        onChangeText={setPath}
        maxLength={1024}
        placeholder="~/.account-relay/claude/claude-work"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        onSubmitEditing={() => void add()}
        style={inputStyle}
        accessibilityLabel={t("Folder to add")}
      />
      <Text style={text.small}>
        {t("Use an absolute path. The tilde (~) points to your home folder.")}
      </Text>
      {error ? <Text style={text.danger}>{error}</Text> : null}
      <Row>
        <Button theme={theme} label={t("Cancel")} tooltip={t("Close without adding an account")} tooltipAlign="end" onPress={onCancel} />
        <Button
          theme={theme}
          tone="primary"
          label={t("Add account")}
          tooltip={t("Check the folder's sign-in and add it")}
          tooltipAlign="end"
          busy={busy}
          disabled={!path.trim()}
          onPress={() => void add()}
        />
      </Row>
    </View>
  );
}

/** A new Claude account's optional proxy, and whether it uses the default sessions folder, asked before its sign-in starts. */
function ProxyStep({
  theme,
  proxy,
  onChange,
  shareSessions,
  onShareSessions,
  onCancel,
  onContinue,
}: {
  theme: Theme;
  proxy: string;
  onChange(proxy: string): void;
  shareSessions: boolean;
  onShareSessions(share: boolean): void;
  onCancel(): void;
  onContinue(): void;
}) {
  const t = useTranslator();
  const text = useText(theme);
  const inputStyle = useInputStyle(theme);
  return (
    <>
      <Text style={text.strong}>{t("Proxy for this account (optional)")}</Text>
      <TextInput
        value={proxy}
        onChangeText={onChange}
        autoFocus
        maxLength={2048}
        placeholder="http://host:port"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={onContinue}
        style={inputStyle}
        accessibilityLabel={t("Proxy URL")}
      />
      <Text style={text.small}>
        {t("Use http:// or https://. Leave the field blank to use the daemon’s network.")}
      </Text>
      <SessionsSwitch value={shareSessions} onValueChange={onShareSessions} />
      <Row>
        <Button theme={theme} label={t("Cancel")} tooltip={t("Close without adding an account")} tooltipAlign="end" onPress={onCancel} />
        <Button
          theme={theme}
          tone="primary"
          label={proxy.trim() ? t("Continue") : t("Continue without a proxy")}
          tooltip={t("Start signing in")}
          tooltipAlign="end"
          onPress={onContinue}
        />
      </Row>
    </>
  );
}

function Waiting({ theme, label }: { theme: Theme; label: string }) {
  const text = useText(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
      <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      <Text style={text.muted}>{label}</Text>
    </View>
  );
}

function Row({ children, start }: { children: ReactNode; start?: boolean }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: start ? "flex-start" : "flex-end" }}>
      {children}
    </View>
  );
}
