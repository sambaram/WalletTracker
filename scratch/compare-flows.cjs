
const { createClient } = require('@supabase/supabase-js');

// 1. Without flowType: 'pkce' (current production code)
const clientDefault = createClient('https://jlocpfuhffavjrnqirnb.supabase.co', 'sb_publishable_8kLLOZrHlwqlMrYXWxbBew_ti1KdGYF', {
  auth: {
    persistSession: false
  }
});

// 2. With flowType: 'pkce'
const clientPkce = createClient('https://jlocpfuhffavjrnqirnb.supabase.co', 'sb_publishable_8kLLOZrHlwqlMrYXWxbBew_ti1KdGYF', {
  auth: {
    flowType: 'pkce',
    persistSession: false
  }
});

(async () => {
  const resDefault = await clientDefault.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'https://cadelyt.com/auth/callback',
      skipBrowserRedirect: true
    }
  });
  console.log('Default flow URL:', resDefault.data?.url);

  const resPkce = await clientPkce.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'https://cadelyt.com/auth/callback',
      skipBrowserRedirect: true
    }
  });
  console.log('PKCE flow URL:', resPkce.data?.url);
})();
