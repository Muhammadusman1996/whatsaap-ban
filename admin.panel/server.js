'use strict';

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const admin = require('firebase-admin');
const path = require('path');

const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Firebase Admin connection
if (!admin.apps.length) {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is missing in Render.');
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  } catch (error) {
    console.error('FIREBASE_SERVICE_ACCOUNT is not valid JSON:', error.message);
    throw new Error('FIREBASE_SERVICE_ACCOUNT must contain the complete service-account JSON.');
  }

  // Some hosting dashboards preserve escaped newline characters in environment values.
  if (typeof serviceAccount.private_key === 'string') {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\\\n/g, '\\n');
  }

  if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email, or private_key.');
  }

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}
const db = admin.firestore();

// Verify Firebase customer ID tokens for customer APIs.
async function requireCustomer(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer (.+)$/);
    if (!match) return res.status(401).json({ error: 'Please login first.' });
    const decoded = await admin.auth().verifyIdToken(match[1]);
    req.customerUid = decoded.uid;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Your session expired. Please login again.' });
  }
}

// Render environment variables
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !SESSION_SECRET) {
  throw new Error(
    'Set ADMIN_EMAIL, ADMIN_PASSWORD and SESSION_SECRET in Render.'
  );
}

// Session
app.use(session({
  name: 'whatsapp_cyber_admin',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000
  }
}));

// Check admin login
function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin === true) {
    return next();
  }

  return res.status(401).json({
    error: 'Please login as admin.'
  });
}

// Admin login
app.post('/api/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim();
    const password = String(req.body.password || '');

    if (
      email.toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase()
    ) {
      return res.status(401).json({
        error: 'Invalid email or password.'
      });
    }

    const passwordMatches = await bcrypt.compare(
      password,
      ADMIN_PASSWORD
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: 'Invalid email or password.'
      });
    }

    req.session.regenerate(err => {
      if (err) {
        return res.status(500).json({
          error: 'Could not create admin session.'
        });
      }

      req.session.isAdmin = true;

      req.session.save(err => {
        if (err) {
          return res.status(500).json({
            error: 'Could not save admin session.'
          });
        }

        return res.json({
          success: true,
          message: 'Admin login successful.'
        });
      });
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      error: 'Login failed.'
    });
  }
});

// Check session
app.get('/api/session', (req, res) => {
  res.json({
    authenticated: req.session?.isAdmin === true
  });
});

// Logout
app.post('/api/logout', (req, res) => {
  req.session.destroy(err => {
    if (err) {
      return res.status(500).json({
        error: 'Logout failed.'
      });
    }

    res.clearCookie('whatsapp_cyber_admin');

    res.json({
      success: true,
      message: 'Logged out.'
    });
  });
});

// Service pricing is stored server-side so customers cannot choose their own charge.
const DEFAULT_SERVICE_PRICES = { BAN: 1500, UNBAN: 2500, CDR: 3000 };
async function getServicePrices() {
  const snap = await db.collection('settings').doc('servicePrices').get();
  const saved = snap.exists ? snap.data() : {};
  return Object.fromEntries(Object.keys(DEFAULT_SERVICE_PRICES).map(key => {
    const value = Number(saved[key]);
    return [key, Number.isFinite(value) && value >= 0 ? value : DEFAULT_SERVICE_PRICES[key]];
  }));
}
app.get('/api/service-prices', async (req, res) => {
  try { res.json(await getServicePrices()); }
  catch (e) { res.status(500).json({ error: 'Could not load service prices.' }); }
});
app.get('/api/admin/service-prices', requireAdmin, async (req, res) => {
  try { res.json(await getServicePrices()); }
  catch (e) { res.status(500).json({ error: 'Could not load service prices.' }); }
});
app.put('/api/admin/service-prices', requireAdmin, async (req, res) => {
  try {
    const prices = {};
    for (const key of Object.keys(DEFAULT_SERVICE_PRICES)) {
      const value = Number(req.body[key]);
      if (!Number.isSafeInteger(value) || value < 0 || value > 10000000)
        return res.status(400).json({ error: 'Enter valid whole-number prices for all services.' });
      prices[key] = value;
    }
    await db.collection('settings').doc('servicePrices').set({ ...prices, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    res.json({ success: true, prices });
  } catch (e) { res.status(500).json({ error: 'Could not save service prices.' }); }
});

// Customer wallet and service endpoints. All balance changes happen on the server.
app.get('/api/me', requireCustomer, async (req, res) => {
  try {
    const snap = await db.collection('customers').doc(req.customerUid).get();
    if (!snap.exists) return res.status(404).json({ error: 'Customer profile not found.' });
    const c = snap.data();
    if (c.blocked || c.deleted) return res.status(403).json({ error: 'Your account is blocked.' });
    res.json({ name: c.name || '', balance: Number(c.balance || 0) });
  } catch (e) { res.status(500).json({ error: 'Could not load wallet.' }); }
});

app.get('/api/my-requests', requireCustomer, async (req, res) => {
  try {
    const snap = await db.collection('requests').where('customerId', '==', req.customerUid).get();
    res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b) => (b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0)));
  } catch (e) { res.status(500).json({ error: 'Could not load requests.' }); }
});

app.get('/api/my-payments', requireCustomer, async (req, res) => {
  try {
    const snap = await db.collection('customers').doc(req.customerUid).collection('payments').get();
    const topups = await db.collection('requests').where('customerId', '==', req.customerUid).where('type', '==', 'topup').get();
    const rows = [...snap.docs.map(d => ({ id:d.id, ...d.data() })), ...topups.docs.map(d => ({ id:d.id, ...d.data() }))];
    rows.sort((a,b)=>(b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0));
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Could not load payment history.' }); }
});

app.post('/api/payment-requests', requireCustomer, async (req, res) => {
  try {
    const amount = Number(req.body.amount);
    const method = String(req.body.method || '').trim().slice(0,80);
    const transactionID = String(req.body.transactionID || '').trim().slice(0,120);
    if (!Number.isFinite(amount) || amount < 1 || amount > 10000000 || !method || !transactionID)
      return res.status(400).json({ error: 'Enter a valid amount, payment method and transaction ID.' });
    const customerRef = db.collection('customers').doc(req.customerUid);
    const customer = await customerRef.get();
    if (!customer.exists || customer.data().blocked || customer.data().deleted)
      return res.status(403).json({ error: 'Customer account is unavailable.' });
    const ref = await db.collection('requests').add({
      type: 'topup', customerId: req.customerUid, customerName: customer.data().name || '',
      customerPhone: customer.data().phone || '', amount, method, transactionID,
      status: 'Pending', createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
    res.status(201).json({ success: true, id: ref.id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not submit payment request.' }); }
});

app.post('/api/requests', requireCustomer, async (req, res) => {
  try {
    const service = String(req.body.service || '').toUpperCase();
    const phone = String(req.body.phone || '').trim();
    const amount = Number(req.body.amount);
    const prices = await getServicePrices();
    if (!Object.prototype.hasOwnProperty.call(prices, service) || amount !== prices[service] || !/^03\d{9}$/.test(phone))
      return res.status(400).json({ error: 'Invalid service, price or WhatsApp number.' });
    const customerRef = db.collection('customers').doc(req.customerUid);
    const requestRef = db.collection('requests').doc();
    const ledgerRef = customerRef.collection('payments').doc();
    const result = await db.runTransaction(async tx => {
      const snap = await tx.get(customerRef);
      if (!snap.exists) throw Object.assign(new Error('Customer profile not found.'), { statusCode:404 });
      const c = snap.data();
      if (c.blocked || c.deleted) throw Object.assign(new Error('Your account is blocked.'), { statusCode:403 });
      const balance = Number(c.balance || 0);
      if (!Number.isFinite(balance) || balance < amount) throw Object.assign(new Error('Insufficient balance. Please add funds first.'), { statusCode:400 });
      const newBalance = balance - amount;
      tx.update(customerRef, { balance:newBalance, updatedAt:admin.firestore.FieldValue.serverTimestamp() });
      tx.set(requestRef, { type:'service', customerId:req.customerUid, customerName:c.name||'', customerPhone:c.phone||'', service, reason:service+' WHATSAPP REQUEST', phone, whatsappNumber:phone, amount, price:amount, status:'Pending', createdAt:admin.firestore.FieldValue.serverTimestamp() });
      tx.set(ledgerRef, { amount:-amount, note:'Service charge: '+service, type:'debit', requestId:requestRef.id, createdAt:admin.firestore.FieldValue.serverTimestamp(), source:'service' });
      return { balance:newBalance };
    });
    res.status(201).json({ success:true, id:requestRef.id, charged:amount, balance:result.balance });
  } catch (e) { res.status(e.statusCode||500).json({ error:e.message||'Could not submit request.' }); }
});

// Dashboard counts
app.get('/api/admin/counts', requireAdmin, async (req, res) => {
  try {
    const [customers, requests] = await Promise.all([
      db.collection('customers').get(),
      db.collection('requests').get()
    ]);

    res.json({
      customers: customers.size,
      requests: requests.size
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load dashboard counts.' });
  }
});

// Get customers
app.get('/api/admin/customers', requireAdmin, async (req, res) => {
  try {
    const snapshot = await db.collection('customers').get();

    const customers = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    res.json(customers);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load customers.' });
  }
});

// Add payment / balance
app.post(
  '/api/admin/customers/:id/payment',
  requireAdmin,
  async (req, res) => {
    try {
      const amount = Number(req.body.amount);
      const note = String(req.body.note || 'Admin payment').slice(0, 300);
      const uid = req.params.id;

      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({
          error: 'Enter a valid payment amount.'
        });
      }

      const customerRef = db.collection('customers').doc(uid);
      const paymentRef = customerRef.collection('payments').doc();

      await db.runTransaction(async transaction => {
        const customer = await transaction.get(customerRef);

        if (!customer.exists) {
          throw new Error('Customer not found.');
        }

        transaction.update(customerRef, {
          balance: admin.firestore.FieldValue.increment(amount),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        transaction.set(paymentRef, {
          amount,
          note,
          type: 'credit',
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          source: 'admin'
        });
      });

      res.json({
        success: true,
        message: 'Payment added successfully.'
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: error.message || 'Payment failed.'
      });
    }
  }
);

// Block / Unblock customer
app.post(
  '/api/admin/customers/:id/block',
  requireAdmin,
  async (req, res) => {
    try {
      const blocked = req.body.blocked;

      if (typeof blocked !== 'boolean') {
        return res.status(400).json({
          error: 'Invalid blocked value.'
        });
      }

      await db.collection('customers').doc(req.params.id).update({
        blocked,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      res.json({
        success: true,
        blocked
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: 'Could not update customer account.'
      });
    }
  }
);

// Disable customer profile
app.delete(
  '/api/admin/customers/:id',
  requireAdmin,
  async (req, res) => {
    try {
      await db.collection('customers').doc(req.params.id).update({
        blocked: true,
        deleted: true,
        deletedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      res.json({
        success: true,
        message: 'Customer profile disabled.'
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: 'Could not disable customer.'
      });
    }
  }
);

// Get payment requests
app.get('/api/admin/requests', requireAdmin, async (req, res) => {
  try {
    const snapshot = await db.collection('requests').get();

    const requests = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    res.json(requests);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: 'Could not load payment requests.'
    });
  }
});

// Approve / Reject payment request (refunds balance on Reject if charged)
app.post(
  '/api/admin/requests/:id',
  requireAdmin,
  async (req, res) => {
    try {
      const status = req.body.status;

      if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({
          error: 'Invalid request status.'
        });
      }

      const requestRef = db.collection('requests').doc(req.params.id);

      await db.runTransaction(async transaction => {
        const requestDoc = await transaction.get(requestRef);

        if (!requestDoc.exists) {
          throw new Error('Payment request not found.');
        }

        const request = requestDoc.data();

        if (request.status === 'Approved' || request.status === 'Rejected') {
          throw new Error('This request has already been reviewed.');
        }

        if (request.customerId && request.type === 'topup' && status === 'Approved') {
          const customerRef = db.collection('customers').doc(request.customerId);
          const customerDoc = await transaction.get(customerRef);
          if (!customerDoc.exists) throw new Error('Customer not found.');
          const credit = Number(request.amount);
          if (!Number.isFinite(credit) || credit <= 0) throw new Error('Invalid top-up amount.');
          transaction.update(customerRef, { balance: admin.firestore.FieldValue.increment(credit), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
          const ledgerRef = customerRef.collection('payments').doc();
          transaction.set(ledgerRef, { amount:credit, note:'Approved top-up '+requestRef.id, type:'credit', requestId:requestRef.id, createdAt:admin.firestore.FieldValue.serverTimestamp(), source:'admin' });
        }

        if (status === 'Rejected' && request.customerId && request.type === 'service' && Number(request.amount) > 0) {
          const customerRef = db.collection('customers').doc(request.customerId);
          const customerDoc = await transaction.get(customerRef);
          if (customerDoc.exists) {
            const refundAmount = Number(request.amount);
            transaction.update(customerRef, { balance: admin.firestore.FieldValue.increment(refundAmount), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            const refundRef = customerRef.collection('payments').doc();
            transaction.set(refundRef, { amount:refundAmount, note:`Refund for rejected request ${requestRef.id}`, type:'refund', requestId:requestRef.id, createdAt:admin.firestore.FieldValue.serverTimestamp(), source:'admin' });
          }
        }

        transaction.update(requestRef, {
          status,
          reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
          reviewedBy: 'admin'
        });
      });

      res.json({
        success: true,
        message: 'Request updated.'
      });

    } catch (error) {
      console.error(error);
      res.status(400).json({
        error: error.message || 'Could not update request.'
      });
    }
  }
);

// Serve website files
app.use(express.static(path.join(__dirname, '..')));

// Admin panel entry points. Keep both URLs working, including trailing slash.
app.get(['/admin', '/admin/'], (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'admin.html'), error => {
    if (error) {
      console.error('Could not serve admin.html:', error.message);
      if (!res.headersSent) res.status(500).send('Admin panel file could not be loaded.');
    }
  });
});

// Lightweight deployment check; does not expose secrets or Firebase credentials.
app.get('/healthz', (req, res) => {
  res.status(200).json({ ok: true, service: 'whatsapp-cyber-admin' });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'index.html'));
});

// Start server
const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`WhatsApp Cyber server running on port ${PORT}`);
});

server.on('error', error => {
  console.error('Server startup error:', error);
  process.exit(1);
});
