// Send one Meta test template to the explicitly configured test recipient.
const { WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEST_RECIPIENT } = process.env;
const recipient = process.argv[2]?.replace(/\D/g, '');
if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID || !recipient || recipient !== WHATSAPP_TEST_RECIPIENT?.replace(/\D/g, '')) {
  console.error('Missing configuration or recipient is not on the local test list.');
  process.exit(1);
}
try {
  const response = await fetch(`https://graph.facebook.com/v23.0/${encodeURIComponent(WHATSAPP_PHONE_ID)}/messages`, {
    method:'POST', headers:{authorization:`Bearer ${WHATSAPP_TOKEN}`,'content-type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',to:recipient,type:'template',template:{name:'hello_world',language:{code:'en_US'}}})
  });
  const body = await response.json();
  if (!response.ok) { console.error(`Meta rejected the test message (HTTP ${response.status}, code ${body.error?.code ?? 'unknown'}).`); process.exit(1); }
  console.log(body.messages?.[0]?.id ? 'Meta accepted the test message.' : 'Meta returned an unexpected response.');
} catch { console.error('Could not reach Meta or read its response.'); process.exit(1); }
