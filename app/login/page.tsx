export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <main className="public"><h1>Staff login</h1>
    <form method="post" action="/api/login">
      <label>Staff number<input name="code" type="password" inputMode="numeric" autoComplete="current-password" required /></label>
      <button>Log in</button>
    </form>
    {error && <p role="alert">{error === 'wait' ? 'Too many tries. Wait 10 minutes.' : 'Wrong number.'}</p>}
    <p><a href="/">Back</a></p></main>;
}
