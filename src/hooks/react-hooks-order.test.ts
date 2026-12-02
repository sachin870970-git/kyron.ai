import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ArtifactPanel } from '../components/ArtifactPanel';
import { VoiceChatModal } from '../components/VoiceChatModal';
import { ErrorBoundary } from '../components/ErrorBoundary';

const HOOK_RE =
  /^(use[A-Z0-9_].*|useState|useEffect|useMemo|useCallback|useRef|useContext|useReducer|useLayoutEffect|useImperativeHandle|useDebugValue|useDeferredValue|useTransition|useId|useSyncExternalStore|useInsertionEffect)$/;

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(full);
    }
  }
  return results;
}

function getCalleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

function isHookCall(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const name = getCalleeName(node.expression);
  if (name && HOOK_RE.test(name)) return name;
  return null;
}

describe('React Rules of Hooks & crash prevention audit', () => {
  it('has zero conditional hooks, loop hooks, nested callback hooks, or hooks after early returns across src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = walkTsFiles(srcDir);
    assert.ok(files.length > 10, 'Expected to scan src TypeScript/React files');

    const findings: Array<{
      file: string;
      fnName: string;
      line: number;
      type: string;
      hook: string;
      returnLine?: number;
    }> = [];

    for (const file of files) {
      const srcText = fs.readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(
        file,
        srcText,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      );

      const checkAnyFn = (
        fnNode:
          | ts.FunctionDeclaration
          | ts.FunctionExpression
          | ts.ArrowFunction
          | ts.MethodDeclaration
      ) => {
        if (!fnNode.body) return;
        let seenReturnLine: number | null = null;

        const visit = (node: ts.Node, inCondOrLoop: boolean) => {
          if (
            node !== fnNode &&
            (ts.isFunctionDeclaration(node) ||
              ts.isFunctionExpression(node) ||
              ts.isArrowFunction(node) ||
              ts.isMethodDeclaration(node))
          ) {
            return;
          }

          if (ts.isReturnStatement(node) && seenReturnLine === null) {
            seenReturnLine =
              sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          }

          const hk = isHookCall(node);
          if (hk) {
            const line =
              sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            let fnName = fnNode.name && ts.isIdentifier(fnNode.name) ? fnNode.name.text : null;
            if (
              !fnName &&
              ts.isVariableDeclaration(fnNode.parent) &&
              ts.isIdentifier(fnNode.parent.name)
            ) {
              fnName = fnNode.parent.name.text;
            } else if (!fnName && ts.isCallExpression(fnNode.parent)) {
              const wrapper = getCalleeName(fnNode.parent.expression);
              if (
                (wrapper === 'memo' || wrapper === 'forwardRef') &&
                ts.isVariableDeclaration(fnNode.parent.parent) &&
                ts.isIdentifier(fnNode.parent.parent.name)
              ) {
                fnName = fnNode.parent.parent.name.text;
              }
            }
            const isCompOrHook = fnName
              ? /^[A-Z]/.test(fnName) || /^use[A-Z0-9_]/.test(fnName)
              : ts.isExportAssignment(fnNode.parent);

            if (!isCompOrHook) {
              findings.push({
                file: path.relative(process.cwd(), file),
                fnName: fnName || '<anonymous>',
                line,
                type: 'HOOK_IN_NON_COMPONENT_FN',
                hook: hk,
              });
            }
            if (inCondOrLoop) {
              findings.push({
                file: path.relative(process.cwd(), file),
                fnName: fnName || '<anonymous>',
                line,
                type: 'CONDITIONAL_OR_LOOP_HOOK',
                hook: hk,
              });
            }
            if (seenReturnLine !== null) {
              findings.push({
                file: path.relative(process.cwd(), file),
                fnName: fnName || '<anonymous>',
                line,
                type: 'HOOK_AFTER_EARLY_RETURN',
                hook: hk,
                returnLine: seenReturnLine,
              });
            }
          }

          const nextCondOrLoop =
            inCondOrLoop ||
            ts.isIfStatement(node) ||
            ts.isConditionalExpression(node) ||
            ts.isForStatement(node) ||
            ts.isForInStatement(node) ||
            ts.isForOfStatement(node) ||
            ts.isWhileStatement(node) ||
            ts.isDoStatement(node) ||
            ts.isSwitchStatement(node) ||
            ts.isTryStatement(node) ||
            (ts.isBinaryExpression(node) &&
              (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
                node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
                node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken));

          ts.forEachChild(node, (child) => visit(child, nextCondOrLoop));
        };

        ts.forEachChild(fnNode.body, (child) => visit(child, false));
      };

      const walkAll = (node: ts.Node) => {
        if (
          ts.isFunctionDeclaration(node) ||
          ts.isFunctionExpression(node) ||
          ts.isArrowFunction(node) ||
          ts.isMethodDeclaration(node)
        ) {
          checkAnyFn(node);
        }
        ts.forEachChild(node, walkAll);
      };

      walkAll(sf);
    }

    assert.deepEqual(
      findings,
      [],
      `Found React Hooks order violations: ${JSON.stringify(findings, null, 2)}`
    );
  });

  it('renders VoiceChatModal in both closed and open states cleanly inside ErrorBoundary', () => {
    const closedHtml = renderToString(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement(VoiceChatModal, {
          isOpen: false,
          onClose: () => {},
          sessionMessages: [],
          currentMode: 'immediate',
        })
      )
    );
    assert.equal(closedHtml, '');

    const openHtml = renderToString(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement(VoiceChatModal, {
          isOpen: true,
          onClose: () => {},
          sessionMessages: [
            {
              id: 'm1',
              role: 'model',
              content: 'Namaste! Main Kavya hoon.',
              timestamp: Date.now(),
            },
          ],
          currentMode: 'immediate',
        })
      )
    );
    assert.ok(openHtml.includes('KYRON Voice Studio'));
    assert.ok(!openHtml.includes('Application Protected from Crash'));
  });

  it('renders ArtifactPanel in both null and populated artifact states cleanly', () => {
    const emptyHtml = renderToString(
      React.createElement(ArtifactPanel, {
        artifact: null,
        onClose: () => {},
      })
    );
    assert.equal(emptyHtml, '');

    const activeHtml = renderToString(
      React.createElement(ArtifactPanel, {
        artifact: {
          id: 'art-1',
          title: 'Demo Snippet',
          type: 'code',
          language: 'typescript',
          content: 'const greet = "hello";',
        },
        onClose: () => {},
      })
    );
    assert.ok(activeHtml.includes('Demo Snippet'));
  });
});
