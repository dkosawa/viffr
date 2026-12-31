import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative, dirname, sep } from 'node:path';

const root = process.cwd();
const allowed = { "viffr-apps": [], branding: [], contracts: [], transcription: [], documents: ['contracts'], files: [], repositories: [], notes: [], 'file-handlers': ['contracts'], 'window-state': [], 'memory-files': ['contracts'], workspaces: ['contracts'], 'workspace-state': ['workspaces', 'window-state'], connections: ['workspaces'], 'session-tasks': [], sessions: ['session-tasks'], 'workspace-tools': [], appearance: [], apps: [], viffs: [] };
function walk(path) {
  // apps/desktop has its own node_modules and build output; neither is project source.
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? ['node_modules', 'dist'].includes(entry.name) ? [] : walk(resolve(path, entry.name)) : /\.tsx?$/.test(entry.name) ? [resolve(path, entry.name)] : []);
}
const errors = [];
for (const file of [...walk(resolve(root, 'packages')), ...walk(resolve(root, 'apps'))]) {
  const local = relative(root, file).split(sep);
  const packageName = local[0] === 'packages' ? local[1] : null;
  const platformImplementation = local[0] === 'apps' && local[1] === 'host' && local[2] === 'platform';
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  function check(specifier) {
    if (!specifier.startsWith('.')) {
      if (packageName) errors.push(`${file}: core packages cannot import external module ${specifier}`);
      if (!platformImplementation && ['node:child_process', 'child_process', 'node-pty'].includes(specifier)) errors.push(`${file}: process launching belongs in apps/host/platform`);
      return;
    }
    const target = relative(root, resolve(dirname(file), specifier)).split(sep);
    if (local[0] === 'apps' && local[1] === 'web' && local[2] === 'src' && target[0] === 'apps' && target[1] === 'host') {
      errors.push(`${file}: browser code must use the host API, not import ${specifier}`);
    }
    if (target[0] === 'apps' && target[1] === 'host' && target[2] === 'platform' && !platformImplementation
        && !['index.ts', 'pty.ts', 'git.ts', 'service.ts'].includes(target.slice(3).join('/'))) errors.push(`${file}: import a platform entry point, not ${specifier}`);
    if (target[0] === 'packages') {
      if (target.slice(2).join('/') !== 'index.ts') errors.push(`${file}: import package public index, not ${specifier}`);
      if (packageName && target[1] !== packageName && !allowed[packageName]?.includes(target[1])) errors.push(`${file}: forbidden dependency on ${target[1]}`);
    } else if (packageName) errors.push(`${file}: core package cannot depend on ${specifier}`);
  }
  function visit(node) {
    if (!platformImplementation && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)
        && node.expression.text === 'process' && ['platform', 'getuid', 'geteuid', 'kill'].includes(node.name.text)) {
      errors.push(`${file}: operating-system policy belongs in apps/host/platform`);
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) check(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      if (node.arguments[0] && ts.isStringLiteral(node.arguments[0])) check(node.arguments[0].text);
      else if (packageName) errors.push(`${file}: computed dependency is not allowed in core packages`);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log('Module boundaries passed.');
