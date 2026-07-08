grammar Policy

// stub grammar for the warehouse policy DSL. The real per-robot rule language
// (guards, if/else, let, match/Maybe, the function/action catalog) lands in a
// later slice — for now this establishes the Langium generator seam so the
// build wires text -> parser -> AST end to end.
entry Model:
    rules+=Rule*;

Rule:
    'rule' name=ID ':';

hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
