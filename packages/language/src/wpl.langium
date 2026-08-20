grammar Wpl

entry Policy:
    // library / declarations files
    (
        isLibrary?='@Library'
        (
            funcDecls+=FunctionDecl |
            typeDecls+=PrimitiveTypeDecl
        )*
    ) |
    // regular rules file
    (
        (
            rules+=Rule
        )*
        defaultRule=DefaultRule
    );

/**
 * General body pattern
 */
fragment Block:
    '{' stmts+=Stmt* '}';

/**
 * Policy rule, named policy with 
 */
Rule:
    'rule' description=STRING 'when' guard=Expr Block;

/**
 * Base rule w/ no constraint
 * Always runs once reached, cannot yield, always last
 */
DefaultRule:
    'default' Block;

/**
 * Generalized WPL statements
 */
Stmt:
    Branch | LetDecl | Call | Match | Yield | Done;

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

/**
 * Let decl w/ static type annotation (fixed type sets)
 */
LetDecl:
    'let' name=ID ':' typeAnnotation=TypeAnnotation '=' expr=Expr;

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
    primTypeDecl=[PrimitiveTypeDecl];

/**
 * Primitive type declaration
 */
PrimitiveTypeDecl:
    'type' name=ID;

/**
 * Maybe type, whose basis is a primitive type
 */
MaybeType:
    'Maybe' '<' maybeTypeDecl=[PrimitiveTypeDecl] '>';

/**
 * Fixed function calling
 */
Call:
    call=[FunctionDecl] '(' (args+=Arg (',' args+=Arg)*)? ')';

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
        (none='none' '=>' '{' noneStmts+=Stmt* '}')?
        ((value='value' '(' param=ParamDecl ')' ) '=>' '{' valueStmts+=Stmt* '}')?
    '}';

/**
 * Yield stops executing the current rule,
 * and yields to the next one below.
 * Doesn't do anything to side-effects generated so far
 */
Yield:
    {infer Yield} 'yield';

/**
 * Indicates we're finished evaluating rules,
 * provides a means to perform an early exit
 */
Done:
    {infer Done} 'done';

/**
 * Referenceable parameter that we can work with
 * Has an explicitly declared type name as well
 */
ParamDecl:
    name=ID ':' typeName=TypeAnnotation;

/**
 * Expr sub-tree
 */
Expr: BinExpr;

/**
 * Binary exprs ordered by decreasing precedence
 */
infix BinExpr on PrimaryExpr:
    right assoc '^'
    > '*' | '/' | '%'
    > '+' | '-'
    > '>=' | '<=' | '<' | '>'
    > '==' | '!='
    > 'and' | 'or';

PrimaryExpr infers Expr:
    '(' expr=Expr ')' |
    UnaryExpr |
    LiteralNum |
    LiteralBool |
    Call |
    Ref;

/**
 * Unary expressions, such as '!' and '-'
 */
UnaryExpr:
    {infer NegationExpr} '!' expr=Expr |
    {infer NegativeExpr} '-' expr=Expr; 

/**
 * Literal nums
 * 1.2, 32, 54.23, etc.
 */
LiteralNum:
    num=NUM;

/**
 * true/false
 */
LiteralBool:
    bool=BOOL;

/**
 * A referenceable node
 */
type Referenceable = LetDecl | ParamDecl;

/**
 * Ref to a var or param
 */
Ref:
    ref=[Referenceable:ID];


/**
 * Function declaration, no body
 */
FunctionDecl:
    'fn' name=ID '(' (params+=ParamDecl (',' params+=ParamDecl)*)? ')' ':' returnType=TypeAnnotation;

terminal BOOL returns boolean: 'true' | 'false';
hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal NUM returns number: /\d*\.\d+|\d+/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;