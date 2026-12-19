WHATSAPP CYBER CUSTOMER PORTAL - WALLET VERSION
================================================

FEATURES
- Firebase Authentication customer registration and login.
- Customer wallet balance shown on dashboard.
- BAN, UNBAN and CDR assistance request options. Default prices: BAN Rs. 1,500; UNBAN Rs. 2,500; CDR Rs. 3,000.
- Server checks balance and deducts it atomically; insufficient balance blocks the request.
- Customer can submit a wallet top-up request with amount, payment method and transaction ID.
- Admin approves a top-up from /admin; only then is the customer's balance credited.
- Rejected paid service requests are refunded automatically.
- Admin can view customers, balances, top-up/service requests, add manual credit, block accounts and change all three service prices from the admin panel.

IMPORTANT SETUP BEFORE DEPLOYMENT
1. Firebase project: enable Email/Password Authentication.
2. Confirm the Firebase web config in firebase-config.js belongs to your project.
3. Create Firestore database and publish firestore.rules.
4. In Render create a Web Service from this repository.
   Root Directory: admin.panel
   Build Command: npm install
   Start Command: npm start
5. Add Render environment variables:
   FIREBASE_SERVICE_ACCOUNT = the complete Firebase service-account JSON on one line
   ADMIN_EMAIL = your admin login email
   ADMIN_PASSWORD = bcrypt hash of your admin password (not plain text)
   SESSION_SECRET = a long random secret
   NODE_ENV = production
6. Open /admin to sign in to the admin panel.

HOW PAYMENTS WORK
- Customer submits amount, payment method and transaction ID.
- The request stays Pending and does NOT increase balance.
- Admin opens /admin > Payment Requests and approves the top-up.
- Balance is credited on the server exactly once. Rejecting a top-up does not credit it.
- A service request is accepted only when wallet balance is sufficient. The charge is deducted in a Firestore transaction.

NOTES
- Payment screenshot selection is not currently uploaded; transaction ID is used for manual verification.
- Never put the Firebase service-account JSON or admin password in frontend files or GitHub.
- BAN/UNBAN are request/appeal assistance only. This portal cannot directly ban or unban WhatsApp accounts.
- This ZIP is source code, not a compiled Android APK.

CDR SAFETY
- CDR is limited to guidance for a customer's own records or records they are legally authorized to access. The portal does not access telecom systems or retrieve another person's private records.
- Service prices are stored in Firestore at settings/servicePrices and can be changed in /admin > Service Prices.


CHROME INSTALL OPTION
- The customer portal now includes an INSTALL APP button for supported Android Chrome browsers.
- Host the site over HTTPS (Render provides HTTPS) and open it in Google Chrome.
- If Chrome does not show the install prompt automatically, use Chrome menu (three dots) > Install app / Add to Home screen.
- This is a PWA installation, not an APK download. This source ZIP does not contain a compiled .apk file. A separate Android build is required to distribute a real APK.


PWA INSTALL FIX
- Added valid 192x192 and 512x512 PNG icons.
- Updated manifest with id, scope, start_url, standalone display and separate icon purposes.
- Updated service worker with an app-shell cache and fetch handling.
- After deployment, clear the old site data/service worker in Chrome and revisit the HTTPS site.
- This remains a PWA installation, not a compiled APK.
