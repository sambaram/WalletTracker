
(async () => {
  const { createClient } = require('@supabase/supabase-js');
  const client = createClient('https://jlocpfuhffavjrnqirnb.supabase.co', 'sb_publishable_8kLLOZrHlwqlMrYXWxbBew_ti1KdGYF', {
    auth: {
      flowType: 'pkce',
      persistSession: false
    }
  });

  const res = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'https://cadelyt.com/auth/callback',
      skipBrowserRedirect: true
    }
  });

  console.log('Generated PKCE OAuth URL:');
  console.log(res.data?.url);

  const url = new URL(res.data?.url);
  console.log('code_challenge present:', url.searchParams.has('code_challenge'));
  console.log('code_challenge_method:', url.searchParams.get('code_challenge_method'));
  console.log('redirect_to:', url.searchParams.get('redirect_to'));
})();
