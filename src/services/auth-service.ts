import { PublicClientApplication, ConfidentialClientApplication, Configuration, AuthenticationResult, CryptoProvider } from "@azure/msal-node";
import http from "node:http";
import net from "node:net";
import { URL } from "node:url";

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  tenantId: string;
  redirectPort: number;
}

const SCOPES = ["Mail.Read", "Mail.ReadBasic", "offline_access"];

export class AuthService {
  private app: PublicClientApplication | ConfidentialClientApplication | null = null;
  private config: AuthConfig | null = null;
  private accessToken: string | null = null;
  private tokenExpiry: number = 0;
  private activeServer: http.Server | null = null;
  private isConfidential = false;

  configure(config: AuthConfig): void {
    this.config = config;
    this.isConfidential = !!config.clientSecret;

    const msalConfig: Configuration = {
      auth: {
        clientId: config.clientId,
        authority: `https://login.microsoftonline.com/${config.tenantId}`,
        ...(this.isConfidential ? { clientSecret: config.clientSecret } : {}),
      },
    };

    this.app = this.isConfidential
      ? new ConfidentialClientApplication(msalConfig)
      : new PublicClientApplication(msalConfig);
  }

  isConfigured(): boolean {
    return this.app !== null && this.config !== null;
  }

  hasValidToken(): boolean {
    return this.accessToken !== null && Date.now() < this.tokenExpiry;
  }

  getAccessToken(): string | null {
    if (this.hasValidToken()) {
      return this.accessToken;
    }
    return null;
  }

  async login(): Promise<boolean> {
    if (!this.app || !this.config) {
      throw new Error("AuthService not configured. Set clientId and tenantId first.");
    }

    this.closeActiveServer();

    const cryptoProvider = new CryptoProvider();
    const { verifier, challenge } = await cryptoProvider.generatePkceCodes();

    const port = await this.findAvailablePort(this.config.redirectPort);
    const redirectUri = `http://localhost:${port}/callback`;

    const authUrl = await this.app.getAuthCodeUrl({
      scopes: SCOPES,
      redirectUri,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    });

    const codePromise = this.waitForAuthCode(port);

    const open = (await import("open")).default;
    await open(authUrl);

    const code = await codePromise;

    if (!code) {
      return false;
    }

    const result = await this.app.acquireTokenByCode({
      code,
      scopes: SCOPES,
      redirectUri,
      codeVerifier: verifier,
    });

    this.handleTokenResult(result);
    return true;
  }

  async refreshAccessToken(): Promise<boolean> {
    if (!this.app) return false;

    try {
      const accounts = await this.app.getTokenCache().getAllAccounts();
      if (accounts.length === 0) return false;

      const result = await this.app.acquireTokenSilent({
        account: accounts[0],
        scopes: SCOPES,
      });

      this.handleTokenResult(result);
      return true;
    } catch {
      return false;
    }
  }

  async getValidAccessToken(): Promise<string | null> {
    if (this.hasValidToken()) {
      return this.accessToken;
    }

    const refreshed = await this.refreshAccessToken();
    if (refreshed) {
      return this.accessToken;
    }

    return null;
  }

  logout(): void {
    this.accessToken = null;
    this.tokenExpiry = 0;
    this.closeActiveServer();
  }

  private handleTokenResult(result: AuthenticationResult | null): void {
    if (!result) return;
    this.accessToken = result.accessToken;
    this.tokenExpiry = result.expiresOn?.getTime() ?? Date.now() + 3600 * 1000;
  }

  private closeActiveServer(): void {
    if (this.activeServer) {
      try { this.activeServer.close(); } catch { /* ignore */ }
      this.activeServer = null;
    }
  }

  private findAvailablePort(startPort: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const tryPort = (port: number) => {
        if (port > startPort + 50) {
          reject(new Error("No available port found"));
          return;
        }

        const tester = net.createServer();
        tester.once("error", () => tryPort(port + 1));
        tester.once("listening", () => {
          tester.close(() => resolve(port));
        });
        tester.listen(port, "127.0.0.1");
      };

      tryPort(startPort);
    });
  }

  private waitForAuthCode(port: number): Promise<string | null> {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? "/", `http://localhost:${port}`);

        if (url.pathname === "/callback") {
          const code = url.searchParams.get("code");
          const error = url.searchParams.get("error");

          if (code) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<html><body style='font-family:system-ui;text-align:center;padding:40px'><h2>Signed in! You can close this window.</h2></body></html>");
            server.close();
            this.activeServer = null;
            resolve(code);
          } else {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(`<html><body style='font-family:system-ui;text-align:center;padding:40px'><h2>Error: ${error ?? "unknown"}</h2></body></html>`);
            server.close();
            this.activeServer = null;
            resolve(null);
          }
        }
      });

      this.activeServer = server;
      server.listen(port, "127.0.0.1");

      setTimeout(() => {
        server.close();
        this.activeServer = null;
        resolve(null);
      }, 120_000);
    });
  }
}
