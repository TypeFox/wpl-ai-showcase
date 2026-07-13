grammar Wpl

entry Policy:
    rules+=Rule*;
    // (persons+=Person | greetings+=Greeting)*;

/**
 * Policy rule, named policy with 
 */
Rule:
    'rule' description=STRING 'when' guard=Expr Block;

fragment Block:
    '{' stmts+=Stmt* '}';

/**
 * Generalized WPL statements
 */
Stmt:
    Branch | LetDecl | Call | Match;

/**
 * Branching instruction
 * May have an elseif / else tailing
 */
Branch:
    'if' '(' cond=Expr ')' Block (elseif=ElseIf)?;

/**
 * ElseIf is branch continuation, with zero or more else-ifs
 * and possibly ending in an else as the cap.
 */
ElseIf:
    'elseif' '(' cond=Expr ')' Block (elseif=ElseIf)? |
    'else' Block;

type TypeName = 'number' | 'bool' | 'Target' | ''

/**
 * Let decl w/ static type annotation (fixed type sets)
 */
LetDecl:
    'let' name=ID ':' typeAnnotation=TypeAnnotation '=' value=Expr;

/**
 * Static type annotation.
 * Either a literal or a Maybe on a lit type
 */
TypeAnnotation:
    PrimitiveType | MaybeType;

/**
 * Base types, encoded as terms
 */
PrimitiveType:
    typeName=PrimitiveTypeName;

/**
 * Maybe type, whose basis is a primitive type
 */
MaybeType:
    'Maybe' '<' typeName=PrimitiveTypeName '>';

/**
 * Fixed function calling
 */
Call:
    call=FunctionName '(' args+=Arg (',' args+=Arg)? ')';

/**
 * Regular function args
 */
Arg:
    value=Expr;

/**
 * Matching instruction
 * Unwraps maybes so we can work on the value (or lack there of)
 * Fixed order of none/value legs, that's it!
 * If one is missing, it's not handled.
 */
Match:
    'match' expr=Expr '{'
        (none='none' ':' Block)?
        ((value='value' '(' name=ID ')') ':' Block)?
    '}';

/**
 * Expr sub-tree
 */
Expr: BinExpr;

infix BinExpr on PrimaryExpr:
    right assoc '^'
    > '*' | '/'
    > '+' | '-'
    > '==' | '!=' | '>=' | '<=' | '<' | '>';

PrimaryExpr infers Expr:
    '(' expr=Expr ')' |
    LiteralNum |
    LiteralBool |
    LiteralCall;

LiteralNum:
    num=NUM;

LiteralBool:
    bool=BOOL;

LiteralCall:
    call=Call;

/*
Base types: Boolean / Target / Item / Maybe<T> where T = Boolean / Target / Item only

rule survive:                                                                                 
    when battery < 20%                                                                          
    then match nearestFreeCharger() {                                                           
    none:     { wait() }                                                                      
    value(c): { goTo(c); charge() }                                                           
    }                                                                                           
default: goTo(dock) 
*/

/**
 * Reserved function names
 */
terminal FunctionName returns string:
    'goTo' |
    'nearestCharger' |
    'nearestFreeCharger' |
    'nearestExpiringOrder' |
    'nearestOrder' |
    'nearestItem' |
    'itemLocation' |
    'distanceTo' |
    'wait' |
    'path' |
    'freeChargerCount' |
    'pendingOrderCount' |
    'claim'  ;
    // TODO any others we're missing

/**
 * Valid primitive type names, reserved
 */
terminal PrimitiveTypeName returns string: 'Number' | 'Bool' | 'Target' | 'Item';

terminal BOOL returns boolean: 'true' | 'false';
hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal NUM returns number: /[0-9]+|[0-9]*\.[0-9]+/;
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