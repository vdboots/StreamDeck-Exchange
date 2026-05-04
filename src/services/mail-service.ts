import { Client } from "@microsoft/microsoft-graph-client";
import { AuthService } from "./auth-service.js";

export interface MailFolder {
  displayName: string;
  unreadItemCount: number;
  totalItemCount: number;
}

export class MailService {
  private authService: AuthService;

  constructor(authService: AuthService) {
    this.authService = authService;
  }

  private async getClient(): Promise<Client> {
    const token = await this.authService.getValidAccessToken();
    if (!token) {
      throw new Error("Not authenticated");
    }

    return Client.init({
      authProvider: (done) => {
        done(null, token);
      },
    });
  }

  async getInboxUnreadCount(): Promise<number> {
    const client = await this.getClient();

    const inbox = await client
      .api("/me/mailFolders/inbox")
      .select("unreadItemCount")
      .get();

    return inbox.unreadItemCount ?? 0;
  }

  async getMailFolderUnreadCount(folderId: string): Promise<number> {
    const client = await this.getClient();

    const folder = await client
      .api(`/me/mailFolders/${folderId}`)
      .select("unreadItemCount")
      .get();

    return folder.unreadItemCount ?? 0;
  }

  async listMailFolders(): Promise<MailFolder[]> {
    const client = await this.getClient();

    const result = await client
      .api("/me/mailFolders")
      .select("displayName,unreadItemCount,totalItemCount")
      .top(50)
      .get();

    return result.value ?? [];
  }
}
