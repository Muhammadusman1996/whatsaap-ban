
import { auth, db } from './firebase-config.js';

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';

import {
  doc,
  setDoc,
  getDoc
} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

const $ = id => document.getElementById(id);

let currentUser = null;
let selectedService = '';
let selectedPrice = 0;
let profileCreationInProgress = false;

let servicePrices = {
  BAN: 1500,
  UNBAN: 2500,
  CDR: 3000
};

function showPage(page) {
  ['register', 'login', 'dashboard'].forEach(id => {
    $(id)?.classList.add('hidden');
  });

  $(page)?.classList.remove('hidden');
}

// API HELPER
async function api(path, options = {}) {
  if (!currentUser) {
    throw new Error('Please login first.');
  }

  const token = await currentUser.getIdToken();

  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token,
      ...(options.headers || {})
    }
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }

  return data;
}

// CREATE ACCOUNT
async function register() {
  const name = $('regName').value.trim();
  const phone = $('regPhone').value.trim();
  const password = $('regPass').value;

  if (!name || !/^03\d{9}$/.test(phone) || password.length < 6) {
    alert('درست نام، پاکستانی موبائل نمبر اور کم از کم 6 حروف کا پاس ورڈ درج کریں۔');
    return;
  }

  try {
    profileCreationInProgress = true;

    const email = phone + '@whatsappcyber.local';

    const cred = await createUserWithEmailAndPassword(
      auth,
      email,
      password
    );

    await setDoc(doc(db, 'customers', cred.user.uid), {
      name,
      phone,
      email,
      balance: 0,
      blocked: false,
      deleted: false,
      createdAt: new Date()
    });

    alert('اکاؤنٹ بن گیا۔ اب آپ لاگ اِن ہیں۔');

  } catch (e) {
    console.error('Registration Error:', e);
    alert('اکاؤنٹ نہیں بن سکا: ' + e.message);

  } finally {
    profileCreationInProgress = false;
  }
}

// LOGIN
async function login() {
  const phone = $('logPhone').value.trim();
  const password = $('logPass').value;

  if (!/^03\d{9}$/.test(phone) || !password) {
    alert('موبائل نمبر اور پاس ورڈ درج کریں۔');
    return;
  }

  try {
    await signInWithEmailAndPassword(
      auth,
      phone + '@whatsappcyber.local',
      password
    );

  } catch (e) {
    console.error('Login Error:', e);
    alert('لاگ اِن ناکام: ' + e.message);
  }
}

// LOGOUT
async function logout() {
  try {
    await signOut(auth);
    showPage('login');
  } catch (e) {
    alert(e.message);
  }
}

// AUTH CHECK
onAuthStateChanged(auth, async user => {
  currentUser = user;

  if (profileCreationInProgress) return;

  if (!user) {
    showPage('register');
    return;
  }

  try {
    const snap = await getDoc(
      doc(db, 'customers', user.uid)
    );

    if (!snap.exists()) {
      throw new Error('Customer profile missing. Please contact admin.');
    }

    const c = snap.data();

    if (c.blocked || c.deleted) {
      alert('آپ کا اکاؤنٹ بند ہے۔ ایڈمن سے رابطہ کریں۔');
      await signOut(auth);
      return;
    }

    $('welcomeName').textContent = c.name || 'Customer';

    showPage('dashboard');

    await loadServicePrices();
    await refreshWallet();
    await loadHistory();
    await loadPayments();

  } catch (e) {
    console.error('Authentication Error:', e);
    alert(e.message);
  }
});

// WALLET
async function refreshWallet() {
  const d = await api('/api/me');

  $('walletBalance').textContent =
    'Rs. ' + Number(d.balance || 0).toLocaleString('en-PK');
}

// SERVICE PRICES
async function loadServicePrices() {
  try {
    const r = await fetch('/api/service-prices');

    if (!r.ok) throw new Error('Price loading failed');

    servicePrices = await r.json();

    ['BAN', 'UNBAN', 'CDR'].forEach(k => {
      const el = $('price' + k);

      if (el) {
        el.textContent =
          'Rs. ' + Number(servicePrices[k] || 0).toLocaleString('en-PK');
      }
    });

  } catch (e) {
    console.warn('Using default service prices:', e);
  }
}

// OPEN ORDER
function openOrder(service) {
  if (!servicePrices[service]) {
    alert('Service price is not available.');
    return;
  }

  selectedService = service;
  selectedPrice = Number(servicePrices[service]);

  $('orderTitle').textContent = service + ' REQUEST';

  $('orderPrice').textContent =
    'Rs. ' + selectedPrice.toLocaleString('en-PK');

  $('orderPanel').classList.remove('hidden');

  $('orderPanel').scrollIntoView({
    behavior: 'smooth'
  });
}

// CLOSE ORDER
function closeOrder() {
  $('orderPanel').classList.add('hidden');
}

// SUBMIT ORDER
async function submitOrder() {
  const number = $('waNumber').value.trim();

  if (!/^03\d{9}$/.test(number)) {
    alert('درست پاکستانی واٹس ایپ نمبر درج کریں۔');
    return;
  }

  try {
    const d = await api('/api/requests', {
      method: 'POST',
      body: JSON.stringify({
        service: selectedService,
        phone: number,
        amount: selectedPrice
      })
    });

    alert(
      'درخواست جمع ہوگئی۔ Rs. ' +
      d.charged +
      ' بیلنس سے کٹ گئے۔'
    );

    $('waNumber').value = '';

    closeOrder();

    await refreshWallet();
    await loadHistory();

  } catch (e) {
    console.error(e);

    if (e.message.toLowerCase().includes('insufficient')) {
      alert('آپ کا بیلنس کم ہے۔ براہ کرم پہلے رقم جمع کروائیں۔');
    } else {
      alert(e.message);
    }
  }
}

// OPEN PAYMENT
function openPayment() {
  $('paymentPanel').classList.remove('hidden');

  $('paymentPanel').scrollIntoView({
    behavior: 'smooth'
  });
}

// CLOSE PAYMENT
function closePayment() {
  $('paymentPanel').classList.add('hidden');
}

// SUBMIT PAYMENT
async function submitPayment() {
  const amount = Number($('paymentAmount').value);
  const method = $('paymentMethod').value.trim();
  const transaction = $('paymentTrx').value.trim();

  if (!Number.isFinite(amount) || amount < 1 || !method || !transaction) {
    alert('رقم، ادائیگی کا طریقہ اور ٹرانزیکشن ID درج کریں۔');
    return;
  }

  try {
    const d = await api('/api/payment-requests', {
      method: 'POST',
      body: JSON.stringify({
        amount,
        method,
        transactionID: transaction
      })
    });

    alert(
      'ادائیگی کی درخواست جمع ہوگئی۔ ایڈمن کی منظوری کے بعد بیلنس شامل ہوگا۔ ID: ' +
      d.id
    );

    $('paymentAmount').value = '';
    $('paymentMethod').value = '';
    $('paymentTrx').value = '';

    closePayment();

    await loadPayments();

  } catch (e) {
    console.error(e);
    alert(e.message);
  }
}

// REQUEST HISTORY
async function loadHistory() {
  const d = await api('/api/my-requests');
  const box = $('history');

  box.replaceChildren();

  if (!d.length) {
    box.textContent = 'ابھی کوئی درخواست نہیں۔';
    return;
  }

  d.forEach(r => {
    const el = document.createElement('div');

    el.className = 'request';

    el.textContent =
      `${r.service || r.reason} | نمبر: ${r.phone || ''} | چارج: Rs. ${r.amount || 0} | اسٹیٹس: ${r.status || 'Pending'}`;

    box.append(el);
  });
}

// PAYMENT HISTORY
async function loadPayments() {
  const d = await api('/api/my-payments');
  const box = $('paymentHistory');

  box.replaceChildren();

  if (!d.length) {
    box.textContent = 'ابھی کوئی ادائیگی نہیں۔';
    return;
  }

  d.forEach(r => {
    const el = document.createElement('div');

    el.className = 'request';

    el.textContent =
      `Rs. ${r.amount} | ${r.method || r.note || ''} | ٹرانزیکشن: ${r.transactionID || '-'} | ${r.status || r.type || 'Pending'}`;

    box.append(el);
  });
}

// MAKE FUNCTIONS AVAILABLE TO HTML
window.register = register;
window.login = login;
window.logout = logout;
window.showPage = showPage;

window.openOrder = openOrder;
window.closeOrder = closeOrder;
window.submitOrder = submitOrder;

window.openPayment = openPayment;
window.closePayment = closePayment;
window.submitPayment = submitPayment;

// PWA INSTALL
let deferredInstallPrompt = null;

const installWrap = $('installWrap');
const installBtn = $('installBtn');

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();

  deferredInstallPrompt = event;

  installWrap?.classList.remove('hidden');
});

if (installBtn) {
  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) {
      alert('Chrome کے تین نقطوں سے Install app یا Add to Home screen منتخب کریں۔');
      return;
    }

    deferredInstallPrompt.prompt();

    await deferredInstallPrompt.userChoice;

    deferredInstallPrompt = null;

    installWrap?.classList.add('hidden');
  });
}

window.addEventListener('appinstalled', () => {
  installWrap?.classList.add('hidden');
});

// SERVICE WORKER
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .catch(err => {
        console.warn('Service Worker Error:', err);
      });
  });
}
