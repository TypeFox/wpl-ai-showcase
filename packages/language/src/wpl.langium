grammar Wpl

entry Model:
    (persons+=Person | greetings+=Greeting)*;

Person:
    'person' name=ID;

Greeting:
    'Hello' person=[Person:ID] '!';

hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal INT returns number: /[0-9]+/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;



// Policy language outlined below...
// TODO put it in place here instead of the hello world one.
// grammar Policy

// // stub grammar for the warehouse policy DSL. The real per-robot rule language
// // (guards, if/else, let, match/Maybe, the function/action catalog) lands in a
// // later slice — for now this establishes the Langium generator seam so the
// // build wires text -> parser -> AST end to end.
// entry Model:
//     rules+=Rule*;

// Rule:
//     'rule' name=ID ':';

// hidden terminal WS: /\s+/;
// terminal ID: /[_a-zA-Z][\w_]*/;

// hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
// hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;