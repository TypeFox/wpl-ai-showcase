import { EmptyFileSystem } from "langium";
import { startLanguageServer } from "langium/lsp";
import { BrowserMessageReader, BrowserMessageWriter } from "vscode-languageclient/browser";
import { createConnection } from "vscode-languageserver/browser";
import { createWplServices } from "wpl-language";

// Create a connection to the client
declare const self: DedicatedWorkerGlobalScope;

const messageReader = new BrowserMessageReader(self);
const messageWriter = new BrowserMessageWriter(self);

const connection = createConnection(messageReader, messageWriter);

// Inject the shared services and language-specific services
const { shared } = createWplServices({ connection, ...EmptyFileSystem });

// Start the language server with the shared services
startLanguageServer(shared);
