export type LoginPageInput = {
  clientName: string;
  hidden: Record<string, string | undefined>;
  error: string | null;
  email: string;
  allowWrite: boolean;
};

function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Tela que aparece quando um app de IA pede para conectar. O formulário volta para /authorize com os
// mesmos parâmetros, e o SDK confere cliente e endereço de retorno de novo antes de chegar na senha.
export function renderLoginPage({ clientName, hidden, error, email, allowWrite }: LoginPageInput): string {
  const fields = Object.entries(hidden)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join("\n      ");
  const alert = error ? `<p class="erro" role="alert">${escape(error)}</p>` : "";
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conectar IA · Finance</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f4f1; --card: #fff; --ink: #1e2422; --muted: #58625e; --line: #d6dad7; --accent: #2e5a4b; --erro: #9a3d12; }
  @media (prefers-color-scheme: dark) { :root { --bg: #131715; --card: #1b201e; --ink: #e5eae7; --muted: #9ba7a2; --line: #323b37; --accent: #8fc7b1; --erro: #f0a684; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: 100%; max-width: 400px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 24px; display: grid; gap: 16px; }
  h1 { margin: 0; font-size: 20px; }
  p { margin: 0; color: var(--muted); }
  label { display: grid; gap: 6px; font-weight: 600; }
  input[type=email], input[type=password] { font: inherit; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; }
  .caixa { display: flex; gap: 10px; align-items: flex-start; font-weight: 400; }
  .caixa input { margin-top: 4px; }
  .caixa small { display: block; color: var(--muted); }
  .acoes { display: flex; gap: 8px; }
  button { font: inherit; padding: 10px 14px; border-radius: 6px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; flex: 1; }
  button[value=allow] { background: var(--accent); border-color: var(--accent); color: var(--card); font-weight: 600; }
  .erro { color: var(--erro); font-weight: 600; }
</style>
</head>
<body>
<main>
  <h1>Conectar ${escape(clientName)}</h1>
  <p>Este app vai poder consultar suas transações, faturas e compromissos. Entre com a sua conta do Finance para liberar.</p>
  ${alert}
  <form method="post" action="/authorize">
      ${fields}
    <label>E-mail
      <input type="email" name="email" autocomplete="username" value="${escape(email)}" required autofocus>
    </label>
    <label>Senha
      <input type="password" name="password" autocomplete="current-password" required>
    </label>
    <label class="caixa">
      <input type="checkbox" name="allow_write" value="yes"${allowWrite ? " checked" : ""}>
      <span>Também pode lançar e mudar dados
        <small>Criar e editar transações manuais e compromissos, mandar para a lixeira e marcar faturas como pagas. Sem esta caixa, o app só lê.</small>
      </span>
    </label>
    <div class="acoes">
      <button type="submit" name="decision" value="deny" formnovalidate>Cancelar</button>
      <button type="submit" name="decision" value="allow">Liberar</button>
    </div>
  </form>
</main>
</body>
</html>`;
}
