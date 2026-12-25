# PrintHub WhatsApp gateway (free, unofficial)

Sends order updates from **your own WhatsApp number** with no Meta account. It links that number as a
"linked device", the same way WhatsApp Web does, and Django sends it messages to deliver.

## Read this first
- It is **not an official WhatsApp product**. WhatsApp's terms do not allow automated messaging this way,
  so the number can be limited or banned. **Use a spare SIM, not your personal number.**
- Keep volume low: only people who turned on WhatsApp updates in their profile are messaged. The gateway waits
  3 seconds between messages.
- It must keep running. If the program stops, updates stop (the order flow itself is not affected).
- The phone holding the number must stay online now and then, like WhatsApp Web.

## Set up (Termux or any computer with Node 18+)
```bash
cd ~/print_hub/whatsapp-gateway
npm install
GATEWAY_KEY=pick-a-long-secret npm start
```
A QR code appears. On the phone with the number: WhatsApp > Linked devices > Link a device > scan it.
(If you run Termux and WhatsApp on the same phone, send the QR to another device or screenshot it and scan from a second phone.)
"WhatsApp connected" means it is ready. The login is kept in the `auth/` folder, so you only scan once.

## Connect Django
Add to `backend/.env` (same secret as above), then restart Django:
```
WHATSAPP_GATEWAY_URL=http://127.0.0.1:3001
WHATSAPP_GATEWAY_KEY=pick-a-long-secret
```
Then open Profile > WhatsApp updates > Turn on > Send a test message.

The gateway only listens on `127.0.0.1`, so it must run on the same machine as Django. On a hosted server
such as Render's free plan it cannot keep a login, so use it on your own phone/PC, or use the official API there.
