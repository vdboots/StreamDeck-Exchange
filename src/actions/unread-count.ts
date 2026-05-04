import streamDeck, {
  action,
  KeyDownEvent,
  SingletonAction,
  WillAppearEvent,
  WillDisappearEvent,
  DidReceiveSettingsEvent,
  SendToPluginEvent,
} from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";
import { AuthService } from "../services/auth-service.js";
import { MailService } from "../services/mail-service.js";

interface UnreadCountSettings {
  clientId: string;
  clientSecret: string;
  tenantId: string;
  redirectPort: number;
  pollIntervalSeconds: number;
  folderId: string;
  folderName: string;
  [key: string]: JsonValue;
}

const DEFAULT_SETTINGS: UnreadCountSettings = {
  clientId: "",
  clientSecret: "",
  tenantId: "common",
  redirectPort: 58921,
  pollIntervalSeconds: 60,
  folderId: "inbox",
  folderName: "Inbox",
};

@action({ UUID: "com.vidabo.exchange.unread-count" })
export class UnreadCountAction extends SingletonAction<UnreadCountSettings> {
  private authService = new AuthService();
  private mailService = new MailService(this.authService);
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isAuthenticated = false;

  override async onWillAppear(ev: WillAppearEvent<UnreadCountSettings>): Promise<void> {
    const settings = { ...DEFAULT_SETTINGS, ...ev.payload.settings };

    if (!settings.clientId) {
      await ev.action.setTitle("Setup\nneeded");
      return;
    }

    this.configureAuth(settings);

    const token = await this.authService.getValidAccessToken();
    if (token) {
      this.isAuthenticated = true;
      await this.updateGlobalAuthState(true);
      await this.fetchAndDisplay(ev, settings);
      this.startPolling(ev, settings);
    } else {
      await ev.action.setTitle("Sign in");
      await this.updateGlobalAuthState(false);
    }
  }

  override async onWillDisappear(_ev: WillDisappearEvent<UnreadCountSettings>): Promise<void> {
    this.stopPolling();
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<UnreadCountSettings>): Promise<void> {
    const settings = { ...DEFAULT_SETTINGS, ...ev.payload.settings };

    if (!settings.clientId) {
      await ev.action.setTitle("Setup\nneeded");
      return;
    }

    this.configureAuth(settings);
    this.stopPolling();

    if (this.isAuthenticated) {
      await this.fetchAndDisplay(ev, settings);
      this.startPolling(ev, settings);
    } else {
      await ev.action.setTitle("Sign in");
    }
  }

  override async onKeyDown(ev: KeyDownEvent<UnreadCountSettings>): Promise<void> {
    const settings = { ...DEFAULT_SETTINGS, ...ev.payload.settings };

    if (!settings.clientId) {
      await ev.action.setTitle("Setup\nneeded");
      return;
    }

    if (!this.isAuthenticated) {
      await this.doLogin(ev, settings);
    } else {
      await this.fetchAndDisplay(ev, settings);
    }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<Record<string, string>, UnreadCountSettings>): Promise<void> {
    const { command } = ev.payload;
    const settings = { ...DEFAULT_SETTINGS, ...(await ev.action.getSettings()) };

    if (command === "login") {
      await this.doLogin(ev, settings);
    } else if (command === "logout") {
      this.authService.logout();
      this.isAuthenticated = false;
      this.stopPolling();
      await this.updateGlobalAuthState(false);
      await ev.action.setTitle("Sign in");
    }
  }

  private configureAuth(settings: UnreadCountSettings): void {
    this.authService.configure({
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
      tenantId: settings.tenantId,
      redirectPort: settings.redirectPort,
    });
  }

  private async doLogin(
    ev: { action: { setTitle(title: string): Promise<void> } },
    settings: UnreadCountSettings
  ): Promise<void> {
    try {
      if (!this.authService.isConfigured()) {
        this.configureAuth(settings);
      }

      await ev.action.setTitle("Signing\nin...");
      const success = await this.authService.login();

      if (success) {
        this.isAuthenticated = true;
        await this.updateGlobalAuthState(true);
        await this.fetchAndDisplay(ev, settings);
        this.startPolling(ev, settings);
      } else {
        await ev.action.setTitle("Sign in\nfailed");
        await this.updateGlobalAuthState(false);
      }
    } catch (err) {
      streamDeck.logger.error("Login failed", err);
      await ev.action.setTitle("Error");
    }
  }

  private async updateGlobalAuthState(authenticated: boolean, email?: string): Promise<void> {
    try {
      await streamDeck.settings.setGlobalSettings({
        isAuthenticated: authenticated,
        userEmail: email ?? "",
      });
    } catch (err) {
      streamDeck.logger.error("Failed to set global settings", err);
    }
  }

  private async fetchAndDisplay(
    ev: { action: { setTitle(title: string): Promise<void> } },
    settings: UnreadCountSettings
  ): Promise<void> {
    try {
      let count: number;

      if (settings.folderId === "inbox") {
        count = await this.mailService.getInboxUnreadCount();
      } else {
        count = await this.mailService.getMailFolderUnreadCount(settings.folderId);
      }

      const label = settings.folderName || "Inbox";
      await ev.action.setTitle(count > 0 ? `${label}\n${count}` : `${label}\n--`);
    } catch (err) {
      streamDeck.logger.error("Failed to fetch unread count", err);

      if (String(err).includes("401") || String(err).includes("Unauthorized")) {
        this.isAuthenticated = false;
        await ev.action.setTitle("Sign in");
        await this.updateGlobalAuthState(false);
        this.stopPolling();
      } else {
        await ev.action.setTitle("Error");
      }
    }
  }

  private startPolling(
    ev: { action: { setTitle(title: string): Promise<void> } },
    settings: UnreadCountSettings
  ): void {
    this.stopPolling();
    const intervalMs = Math.max(settings.pollIntervalSeconds, 15) * 1000;
    this.pollTimer = setInterval(async () => {
      await this.fetchAndDisplay(ev, settings);
    }, intervalMs);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
