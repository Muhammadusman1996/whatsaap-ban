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

  const serviceAccount = JSON.parse(
    process.env.FIREBASE_SERVICE_ACCOUNT
  );

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}
app.use(async (req, res, next) => {
  if (req.path === '/login' || req.path === '/register') {
    return next();
  }

  try {
    const userId = req.user?.uid;
    if (!userId) {
      return res.status(401).json({ error: 'صارف لاگ ان نہیں ہے' });
    }

    const userDoc = await db.collection('users').doc(userId).get();

    const requiredAmount = 1500;
    if (!userDoc.exists || userDoc.data().balance < requiredAmount) {
      return res.status(403).json({ error: 'بیلنس ناکافی ہے، براہ کرم بیلنس ایڈ کریں' });
    }

    next();
  } catch (error) {
    return res.status(500).json({ error: 'سرور کی خرابی' });
  }
};

const db = admin.firestore();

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

// Customer submit ban/service request AFTER checking balance
app.post('/api/requests', async (req, res) => {
  try {
    const customerId = String(req.body.customerId || '').trim();
    const phone = String(req.body.phone || '').trim();
    const reason = String(req.body.reason || 'Ban request').trim().slice(0, 300);
    const amount = Number(req.body.amount);

    if (!customerId) {
      return res.status(400).json({ error: 'Customer ID is required.' });
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Enter a valid request amount.' });
    }

    const customerRef = db.collection('customers').doc(customerId);
    const requestRef = db.collection('requests').doc();
    const paymentRef = customerRef.collection('payments').doc();

    const result = await db.runTransaction(async transaction => {
      const customerDoc = await transaction.get(customerRef);

      if (!customerDoc.exists) {
        const err = new Error('Customer not found.');
        err.statusCode = 404;
        throw err;
      }

      const customer = customerDoc.data();

      if (customer.blocked === true || customer.deleted === true) {
        const err = new Error('Customer account is blocked or disabled.');
        err.statusCode = 403;
        throw err;
      }

      const currentBalance = Number(customer.balance || 0);

      if (!Number.isFinite(currentBalance) || currentBalance < amount) {
        const err = new Error('Insufficient balance.');
        err.statusCode = 400;
        throw err;
      }

      const newBalance = currentBalance - amount;

      transaction.update(customerRef, {
        balance: newBalance,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      transaction.set(requestRef, {
        customerId,
        phone: phone || customer.phone || '',
        reason,
        amount,
        status: 'Pending',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });

      transaction.set(paymentRef, {
        amount: -amount,
        note: `Request charge: ${reason}`,
        type: 'debit',
        requestId: requestRef.id,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        source: 'request'
      });

      return { requestId: requestRef.id, balance: newBalance };
    });

    return res.status(201).json({
      success: true,
      message: 'Request submitted and balance deducted.',
      requestId: result.requestId,
      balance: result.balance
    });
  } catch (error) {
    console.error('Create request error:', error);
    const status = error.statusCode || 500;
    return res.status(status).json({
      error: error.message || 'Could not submit request.'
    });
  }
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

        if (status === 'Rejected' && request.customerId && Number(request.amount) > 0) {
          const customerRef = db.collection('customers').doc(request.customerId);
          const customerDoc = await transaction.get(customerRef);

          if (customerDoc.exists) {
            const refundAmount = Number(request.amount);
            transaction.update(customerRef, {
              balance: admin.firestore.FieldValue.increment(refundAmount),
              updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });

            const refundRef = customerRef.collection('payments').doc();
            transaction.set(refundRef, {
              amount: refundAmount,
              note: `Refund for rejected request ${requestRef.id}`,
              type: 'refund',
              requestId: requestRef.id,
              createdAt: admin.firestore.FieldValue.serverTimestamp(),
              source: 'admin'
            });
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

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`WhatsApp Cyber server running on port ${PORT}`);
});
