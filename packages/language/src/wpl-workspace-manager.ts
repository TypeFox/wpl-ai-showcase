import { DefaultWorkspaceManager, URI } from "langium";
import type {
    LangiumDocument,
    LangiumDocumentFactory,
    WorkspaceFolder,
} from "langium";
import type { LangiumSharedServices } from "langium/lsp";
import { builtins } from "./wpl-builtins.js";

/**
 * Customized workspace manager that loads a built-in lib
 */
export class WPLWorkspaceManager extends DefaultWorkspaceManager {
    private readonly docFactory: LangiumDocumentFactory;

    constructor(services: LangiumSharedServices) {
        super(services);
        this.docFactory = services.workspace.LangiumDocumentFactory;
    }

    protected override async loadAdditionalDocuments(
        folders: WorkspaceFolder[],
        collector: (document: LangiumDocument) => void,
    ): Promise<void> {
        await super.loadAdditionalDocuments(folders, collector);
        const doc = this.docFactory.fromString(
            builtins,
            URI.parse("builtin:///builtins.wpl"),
        );
        collector(doc);
    }
}
