import streamDeck from "@elgato/streamdeck";
import { UnreadCountAction } from "./actions/unread-count.js";

streamDeck.actions.registerAction(new UnreadCountAction());
streamDeck.connect();
