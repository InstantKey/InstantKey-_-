const enc = new TextEncoder(), dec = new TextDecoder();
const INDEX_KEY = "instantkey_idx_v2", STORAGE_PREFIX = "ik_vault:";

let currentVaultName = null, unlockedKey = null, vaultData = { items: [] };
let lockDeadline = null, countdownInterval = null;

const $ = id => document.getElementById(id);

const b64 = b => btoa(String.fromCharCode(...b));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function deriveKey(master, k2, salt, iterations) {
  const baseKey = await crypto.subtle.importKey("raw", enc.encode(master + "::" + k2), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, baseKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function encryptJson(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

async function decryptJson(key, payload) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(payload.iv) }, key, unb64(payload.ct));
  return JSON.parse(dec.decode(pt));
}

const getStorageKey = n => STORAGE_PREFIX + n.toLowerCase();
const loadIndex = () => JSON.parse(localStorage.getItem(INDEX_KEY)) || ["Default"];
const saveIndex = idx => localStorage.setItem(INDEX_KEY, JSON.stringify(idx));

// ============================================
// FUNGSI RECOVERY YANG BENAR-BENAR BEKERJA
// ============================================
async function encryptWithRecoveryKey(data, recoveryKey) {
  // Gunakan PBKDF2 untuk derive key dari recovery key
  const recoveryKeyMaterial = await crypto.subtle.importKey(
    "raw", 
    enc.encode(recoveryKey), 
    "PBKDF2", 
    false, 
    ["deriveKey"]
  );
  
  const salt = new Uint8Array(16); // Salt tetap untuk recovery
  const recoveryCryptoKey = await crypto.subtle.deriveKey(
    { 
      name: "PBKDF2", 
      salt: salt, 
      iterations: 100000, 
      hash: "SHA-256" 
    },
    recoveryKeyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv },
    recoveryCryptoKey,
    enc.encode(JSON.stringify(data))
  );
  
  return {
    iv: b64(iv),
    ct: b64(new Uint8Array(ct)),
    salt: b64(salt)
  };
}

async function decryptWithRecoveryKey(encryptedData, recoveryKey) {
  try {
    // Gunakan PBKDF2 untuk derive key dari recovery key
    const recoveryKeyMaterial = await crypto.subtle.importKey(
      "raw", 
      enc.encode(recoveryKey), 
      "PBKDF2", 
      false, 
      ["deriveKey"]
    );
    
    const recoveryCryptoKey = await crypto.subtle.deriveKey(
      { 
        name: "PBKDF2", 
        salt: unb64(encryptedData.salt), 
        iterations: 100000, 
        hash: "SHA-256" 
      },
      recoveryKeyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(encryptedData.iv) },
      recoveryCryptoKey,
      unb64(encryptedData.ct)
    );
    
    return JSON.parse(dec.decode(pt));
  } catch (error) {
    console.error("Decrypt with recovery key error:", error);
    throw new Error("Gagal mendekripsi dengan recovery key");
  }
}

// ============================================
// FUNGSI EXPORT & IMPORT BACKUP
// ============================================
async function exportBackup() {
  if (!unlockedKey) {
    alert("🔒 Buka vault terlebih dahulu sebelum export!");
    return;
  }
  
  try {
    const backupData = {
      version: "1.0",
      vaultName: currentVaultName,
      timestamp: new Date().toISOString(),
      itemCount: vaultData.items.length,
      data: vaultData,
      note: "Backup dari InstantKey Vault - Simpan file ini di tempat aman!"
    };
    
    // Format nama file: vault-nama-tanggal.json
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const fileName = `backup-vault-${currentVaultName}-${dateStr}.json`;
    
    // Buat file JSON
    const jsonStr = JSON.stringify(backupData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    // Buat link download
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    
    // Cleanup
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
    
    alert(`✅ Backup berhasil!\n\nFile: ${fileName}\nItem: ${vaultData.items.length} password\n\nSimpan file ini di:\n• Google Drive/Dropbox\n• Flashdisk\n• Komputer lain`);
    
  } catch (error) {
    console.error("Export error:", error);
    alert("❌ Gagal membuat backup!");
  }
}

async function importBackup(file) {
  if (!unlockedKey) {
    alert("🔒 Buka vault terlebih dahulu sebelum import!");
    return;
  }
  
  if (!file || !file.name.endsWith('.json')) {
    alert("❌ File harus format JSON!");
    return;
  }
  
  const reader = new FileReader();
  
  reader.onload = async function(e) {
    try {
      const backupData = JSON.parse(e.target.result);
      
      // Validasi file backup
      if (!backupData.vaultName || !backupData.data || !backupData.data.items) {
        throw new Error("Format file backup tidak valid!");
      }
      
      // Konfirmasi import
      const confirmMsg = `📥 IMPORT BACKUP\n\n` +
        `Vault: ${backupData.vaultName}\n` +
        `Tanggal: ${new Date(backupData.timestamp).toLocaleString()}\n` +
        `Item: ${backupData.data.items.length} password\n\n` +
        `Data saat ini: ${vaultData.items.length} item\n\n` +
        `Yakin ingin import? Data lama akan DITIMPA!`;
      
      if (!confirm(confirmMsg)) {
        return;
      }
      
      // Ganti data vault dengan data backup
      vaultData = backupData.data;
      
      // Simpan ke localStorage
      await saveVault();
      
      // Refresh tampilan
      renderTable();
      
      alert(`✅ Import berhasil!\n\n` +
        `${backupData.data.items.length} item telah dipulihkan.\n` +
        `Vault: ${currentVaultName}\n\n` +
        `💡 Tips: Setelah import, segera buat backup baru!`);
      
    } catch (error) {
      console.error("Import error:", error);
      alert(`❌ Gagal import backup!\n\nError: ${error.message}\n\nPastikan file backup valid.`);
    }
  };
  
  reader.onerror = function() {
    alert("❌ Gagal membaca file!");
  };
  
  reader.readAsText(file);
}

// Fungsi untuk handle file input
function handleImportFile(event) {
  const file = event.target.files[0];
  if (file) {
    importBackup(file);
  }
  // Reset input agar bisa upload file yang sama lagi
  event.target.value = '';
}

function showRecoveryNotification(key) {
  const oldModal = document.getElementById('custom-recovery-modal');
  if (oldModal) oldModal.remove();

  const modal = document.createElement('div');
  modal.id = 'custom-recovery-modal';
  Object.assign(modal.style, {
    position: 'fixed', inset: '0', backgroundColor: 'rgba(0,0,0,0.85)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    zIndex: '9999', backdropFilter: 'blur(8px)', fontFamily: 'sans-serif'
  });

  modal.innerHTML = `
    <div style="background:#161c2d; padding:30px; border-radius:20px; border:1px solid #7c5cff; width:90%; max-width:450px; text-align:center; box-shadow: 0 20px 50px rgba(0,0,0,0.5);">
      <div style="font-size:40px; margin-bottom:15px;">🔑</div>
      <h3 style="color:#fff; margin:0 0 10px 0;">RECOVERY KEY TERBENTUK</h3>
      <p style="color:#94a3b8; font-size:13px; line-height:1.5;">Simpan kode ini baik-baik. Anda membutuhkannya jika lupa Master Password.</p>
      <div style="display:flex; gap:10px; margin:20px 0; align-items:stretch;">
        <div id="rec-box" style="flex:1; background:#000; color:#22d3ee; padding:15px; border-radius:10px; border:1px dashed #22d3ee; font-family:monospace; font-size:13px; word-break:break-all; text-align:left;">${key}</div>
        <button id="copy-rec-btn" style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:#fff; border-radius:10px; padding:0 15px; cursor:pointer;">Copy</button>
      </div>
      <button id="close-rec-btn" style="width:100%; padding:12px; border-radius:10px; border:none; background:linear-gradient(135deg, #6366f1, #a855f7); color:#fff; font-weight:bold; cursor:pointer;">Tutup & Mengerti</button>
    </div>
  `;
  document.body.appendChild(modal);
  document.getElementById('copy-rec-btn').onclick = () => {
    navigator.clipboard.writeText(key);
    document.getElementById('copy-rec-btn').innerText = '✅';
    setTimeout(() => document.getElementById('copy-rec-btn').innerText = '📋', 2000);
  };
  document.getElementById('close-rec-btn').onclick = () => modal.remove();
}

function updateStatusDisplay(text) {
    const statusBox = $("status");
    statusBox.innerHTML = `
        <div>${text}</div>
        <div style="font-size: 11px; color: rgba(255,255,255,0.4); margin-top: 6px; font-weight: normal; font-style: italic;">
            ⚠️ Data hanya di browser ini. Backup berkala!
        </div>
    `;
}

function toggleVaultAccess(isUnlocked) {
    const addPanel = document.querySelector('.panel:nth-of-type(2)'); 
    const tablePanel = document.querySelector('.panel:nth-of-type(3)'); 
    
    document.body.style.paddingBottom = "50px";

    if (addPanel) {
        addPanel.style.display = isUnlocked ? 'block' : 'none';
        const header = addPanel.querySelector('h3');
        if (header) {
            header.innerHTML = 'Amankan akun Anda 🔐';
            header.style.marginBottom = "5px";
        }
        
        const subHeader = addPanel.querySelector('p');
        if (subHeader) {
            subHeader.textContent = 'Data terenkripsi & tersimpan di browser kamu';
            subHeader.style.fontSize = "13px";
            subHeader.style.opacity = "0.7";
            subHeader.style.marginBottom = "20px";
        }

        if ($("label")) $("label").placeholder = "Mis: Gmail pribadi";
        if ($("site")) $("site").placeholder = "https://example.com";
        if ($("user")) $("user").placeholder = "Email/username";
        if ($("pass")) $("pass").placeholder = "Password";

        let note = document.getElementById('form-note');
        if (!note) {
            note = document.createElement('p');
            note.id = 'form-note';
            note.style = 'font-size: 11px; color: rgba(255,255,255,0.4); margin-top: 20px; line-height: 1.6; margin-left: 15px;';
            addPanel.appendChild(note);
        }
        note.innerHTML = '<i>Semua data telah terenkripsi  sebelum disimpan. Kosongkan jika tidak diperlukan.</i>';
        
        // Tambah tombol backup di bawah form
        let backupSection = document.getElementById('backup-section');
        if (!backupSection && isUnlocked) {
            backupSection = document.createElement('div');
            backupSection.id = 'backup-section';
            backupSection.style = 'margin-top: 25px; padding-top: 15px; border-top: 1px solid rgba(255,255,255,0.1); text-align: center;';
            backupSection.innerHTML = `
                <p style="font-size: 12px; color: rgba(255,255,255,0.5); margin-bottom: 10px;">💾 Backup & Restore</p>
                <div style="display: flex; gap: 10px; justify-content: center;">
                    <button onclick="exportBackup()" class="btn" style="font-size: 12px; padding: 8px 15px;">
                        📥 Export Backup
                    </button>
                    <label class="btn" style="font-size: 12px; padding: 8px 15px; cursor: pointer;">
                        📤 Import Backup
                        <input type="file" accept=".json" onchange="handleImportFile(event)" 
                               style="display: none;">
                    </label>
                </div>
                <p style="font-size: 10px; color: rgba(255,255,255,0.3); margin-top: 8px; line-height: 1.4;">
                    ⚠️ Backup data sebelum uninstall browser atau pindah device!
                </p>
            `;
            addPanel.appendChild(backupSection);
        }
        
        if (backupSection) {
            backupSection.style.display = isUnlocked ? 'block' : 'none';
        }
    }

    if (tablePanel) {
        tablePanel.style.display = isUnlocked ? 'block' : 'none';
        tablePanel.style.marginBottom = "20px";
        const tableHeader = tablePanel.querySelector('h3');
        if (tableHeader) tableHeader.textContent = 'Daftar';
        
        const tableSub = tablePanel.querySelector('p');
        if (tableSub) {
            tableSub.innerHTML = 'Tekan 👁 untuk melihat, otomatis tersembunyi lagi (2.5 detik)';
            tableSub.style.fontSize = "12px";
            tableSub.style.opacity = "0.6";
        }
    }
}

function loadVaultMetadata() {
  const envRaw = localStorage.getItem(getStorageKey(currentVaultName));
  const k2Input = $("k2Label");
  if (envRaw) {
    const env = JSON.parse(envRaw);
    k2Input.value = env.k2_label || "";
    k2Input.disabled = true;
    k2Input.style.opacity = "0.7";
  } else {
    k2Input.value = ""; k2Input.disabled = false; k2Input.style.opacity = "1";
  }
}

async function saveVault() {
  if (!unlockedKey) return;
  const env = JSON.parse(localStorage.getItem(getStorageKey(currentVaultName)));
  env.payload = await encryptJson(unlockedKey, vaultData);
  localStorage.setItem(getStorageKey(currentVaultName), JSON.stringify(env));
}

// ============================================
// PERBAIKAN: unlockOrCreate dengan recovery key yang BENAR
// ============================================
async function unlockOrCreate() {
  const m = $("master").value.trim(), 
        k2 = $("k2Value").value.trim(), 
        k2L = $("k2Label").value.trim();
  
  if (!m) return alert("Isi Master Password!");
  const envRaw = localStorage.getItem(getStorageKey(currentVaultName));

  if (!envRaw) {
    // BUAT VAULT BARU
    if (!k2 || !k2L) return alert("Vault baru butuh Kunci Kedua & Label!");
    
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const recoveryKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), 
      b => b.toString(16).padStart(2, '0')).join(''); // 32 karakter hex
    
    // 1. Buat key dari master password + k2
    unlockedKey = await deriveKey(m, k2, salt, 210000);
    vaultData = { items: [] };
    
    // 2. Simpan master key yang dienkripsi dengan recovery key
    //    Ini kunci untuk reset password nanti
    const masterKeyForRecovery = await encryptWithRecoveryKey({
      masterPassword: m,
      secondKey: k2,
      salt: Array.from(salt)
    }, recoveryKey);
    
    const env = { 
      salt: b64(salt), 
      iterations: 210000, 
      k2_label: k2L, 
      // Hash recovery key untuk verifikasi
      recovery_hash: b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(recoveryKey)))),
      // Master key yang dienkripsi dengan recovery key
      recovery_master_key: masterKeyForRecovery,
      // Data vault yang dienkripsi dengan master key
      payload: await encryptJson(unlockedKey, vaultData)
    };
    
    localStorage.setItem(getStorageKey(currentVaultName), JSON.stringify(env));
    
    // Tampilkan recovery key SEKALI SAJA
    showRecoveryNotification(recoveryKey);
    finishUnlock();
  } else {
    // BUKA VAULT YANG ADA
    const env = JSON.parse(envRaw);
    try {
      unlockedKey = await deriveKey(m, k2, unb64(env.salt), env.iterations);
      vaultData = await decryptJson(unlockedKey, env.payload);
      finishUnlock();
    } catch (error) {
      console.error("Unlock error:", error);
      alert("Kombinasi password salah!");
    }
  }
}

// ============================================
// FUNGSI UNLOCK & LOCK DENGAN KONTROL TOMBOL
// ============================================
function finishUnlock() {
  updateStatusDisplay("Terbuka Vault: " + currentVaultName);
  
  // Tombol yang AKTIF saat vault TERBUKA
  $("addBtn").disabled = $("lockBtn").disabled = $("genBtn").disabled = false;
  
  // Tombol yang NONAKTIF saat vault TERBUKA
  $("unlockBtn").disabled = $("master").disabled = $("k2Value").disabled = true;
  
  // NONAKTIFKAN tombol Forgot Password saat vault terbuka
  $("recoveryBtn").disabled = true;
  $("recoveryBtn").style.opacity = "0.5";
  $("recoveryBtn").style.cursor = "not-allowed";
  $("recoveryBtn").title = "Tombol tidak tersedia saat vault terbuka";
  
  // NONAKTIFKAN tombol Tambah Vault Baru saat vault terbuka
  $("newVaultBtn").disabled = true;
  $("newVaultBtn").style.opacity = "0.5";
  $("newVaultBtn").style.cursor = "not-allowed";
  $("newVaultBtn").title = "Tambah vault tidak tersedia saat vault terbuka";
  
  toggleVaultAccess(true);
  renderTable(); 
  armIdleLock();
}

function lock() {
  unlockedKey = null;
  
  // Reset input fields
  $("master").value = $("k2Value").value = "";
  
  // Tombol yang AKTIF saat vault TERKUNCI
  $("master").disabled = $("k2Value").disabled = $("unlockBtn").disabled = false;
  
  // Tombol yang NONAKTIF saat vault TERKUNCI
  $("addBtn").disabled = $("lockBtn").disabled = $("genBtn").disabled = true;
  
  // AKTIFKAN tombol Forgot Password saat vault terkunci
  $("recoveryBtn").disabled = false;
  $("recoveryBtn").style.opacity = "1";
  $("recoveryBtn").style.cursor = "pointer";
  $("recoveryBtn").title = "Lupa password? Klik untuk reset dengan Recovery Key";
  
  // AKTIFKAN tombol Tambah Vault Baru saat vault terkunci
  $("newVaultBtn").disabled = false;
  $("newVaultBtn").style.opacity = "1";
  $("newVaultBtn").style.cursor = "pointer";
  $("newVaultBtn").title = "Tambah vault baru";
  
  updateStatusDisplay("Terkunci.");
  toggleVaultAccess(false);
  renderTable(); 
  disarmIdleLock(); 
  loadVaultMetadata();
}

function resetDeadline() {
  if (!unlockedKey) return;
  const mins = parseInt($("idleMinutes").value) || 5;
  lockDeadline = Date.now() + (mins * 60 * 1000);
  updateTimerDisplay();
}

function updateTimerDisplay() {
  if (!unlockedKey || !lockDeadline) return;
  const diff = lockDeadline - Date.now();
  if (diff <= 0) return lock();
  const secTotal = Math.floor(diff / 1000);
  $("autolockTimer").classList.remove("hidden");
  $("timerText").textContent = `${Math.floor(secTotal / 60)}:${(secTotal % 60).toString().padStart(2, '0')}`;
}

function armIdleLock() { disarmIdleLock(); resetDeadline(); countdownInterval = setInterval(updateTimerDisplay, 1000); }
function disarmIdleLock() { if (countdownInterval) clearInterval(countdownInterval); countdownInterval = null; lockDeadline = null; $("autolockTimer").classList.add("hidden"); }

["mousedown", "keydown", "mousemove", "touchstart"].forEach(evt => {
  document.addEventListener(evt, () => { if (unlockedKey) resetDeadline(); }, { passive: true });
});

function renderTable() {
  const tb = $("tbody");
  const tablePanel = document.querySelector('.panel:nth-of-type(3)');
  tb.innerHTML = "";

  if (tablePanel && !tablePanel.querySelector(".custom-table-header")) {
    const headerDiv = document.createElement("div");
    headerDiv.className = "custom-table-header";
    headerDiv.style.padding = "18px 16px 8px 16px";

    headerDiv.innerHTML = `
      <h3 style="margin:0; font-size:18px; font-weight:700;">Daftar</h3>
      <p style="margin:6px 0 0 0; font-size:13px; opacity:.6;">
        Tekan tombol Reveal untuk melihat, otomatis tersembunyi lagi (2.5 detik)
      </p>
    `;

    tablePanel.insertBefore(headerDiv, tablePanel.querySelector(".table-wrap"));
  }

  if (!unlockedKey) return;

  vaultData.items.forEach((it, i) => {
    const tr = document.createElement("tr");

    tr.innerHTML = `
      <td>
        <div style="display:flex; align-items:center; gap:8px;">
          <code>••••</code>
          <button class="btn primary" 
            style="padding:6px 12px; font-size:12px;"
            onclick="reveal(${i},'label',this)">Reveal</button>
        </div>
      </td>

      <td>
        <div style="display:flex; align-items:center; gap:8px;">
          <code>••••</code>
          <button class="btn primary"
            style="padding:6px 12px; font-size:12px;"
            onclick="copy('${it.site}')">Copy</button>
        </div>
      </td>

      <td>
        <div style="display:flex; align-items:center; gap:8px;">
          <code>••••</code>
          <button class="btn primary"
            style="padding:6px 12px; font-size:12px;"
            onclick="copy('${it.username}')">Copy</button>
        </div>
      </td>

      <td>
        <div style="display:flex; align-items:center; gap:8px;">
          <code>••••</code>
          <button class="btn primary"
            style="padding:6px 12px; font-size:12px;"
            onclick="copy('${it.password}')">Copy</button>
        </div>
      </td>

      <td>
        <button class="btn"
          style="padding:6px 12px; font-size:12px; border:1px solid rgba(255,77,109,.5); color:#ff4d6d;"
          onclick="delItem(${i})">Hapus</button>
      </td>
    `;

    tb.appendChild(tr);
  });
}

window.reveal = (i, f, btn) => { 
    btn.previousElementSibling.textContent = vaultData.items[i][f]; 
    resetDeadline(); 
    setTimeout(() => btn.previousElementSibling.textContent = "••••", 2500); 
};
window.copy = t => { navigator.clipboard.writeText(t); resetDeadline(); };
window.delItem = async i => { if (confirm("Hapus?")) { vaultData.items.splice(i, 1); await saveVault(); renderTable(); resetDeadline(); } };

$("unlockBtn").onclick = unlockOrCreate;
$("lockBtn").onclick = lock;

// --- LOGIKA VALIDASI WAJIB ISI ---
$("addBtn").onclick = async () => {
  const labelVal = $("label").value.trim();
  const siteVal = $("site").value.trim();
  const userVal = $("user").value.trim();
  const passVal = $("pass").value.trim();

  if (!labelVal) return alert("Label perlu diisi!");
  if (!siteVal) return alert("Website perlu diisi!");
  if (!userVal) return alert("Username perlu diisi!");
  if (!passVal) return alert("Password perlu diisi!");

  vaultData.items.push({ 
    label: labelVal, 
    site: siteVal, 
    username: userVal, 
    password: passVal 
  });

  await saveVault(); 
  renderTable();
  ["label", "site", "user", "pass"].forEach(id => $(id).value = "");
  resetDeadline();
};

const refreshVaults = (p) => {
  const sel = $("vaultSelect"); sel.innerHTML = "";
  loadIndex().forEach(n => { const o = document.createElement("option"); o.value = n; o.textContent = n; sel.appendChild(o); });
  currentVaultName = p || sel.value; sel.value = currentVaultName;
  loadVaultMetadata();
  toggleVaultAccess(false);
  
  // Pastikan tombol recovery aktif saat awal
  $("recoveryBtn").disabled = false;
  $("recoveryBtn").style.opacity = "1";
  $("recoveryBtn").style.cursor = "pointer";
  $("recoveryBtn").title = "Lupa password? Klik untuk reset dengan Recovery Key";
  
  // Pastikan tombol newVaultBtn aktif saat awal
  $("newVaultBtn").disabled = false;
  $("newVaultBtn").style.opacity = "1";
  $("newVaultBtn").style.cursor = "pointer";
  $("newVaultBtn").title = "Tambah vault baru";
};

$("newVaultBtn").onclick = () => { 
  // Cek apakah tombol disabled
  if ($("newVaultBtn").disabled) {
    alert("Tambah vault baru tidak tersedia saat vault terbuka. Lock vault terlebih dahulu.");
    return;
  }
  
  const n = prompt("Nama Vault Baru:"); 
  if (n) { 
    const idx = loadIndex(); 
    if(!idx.includes(n)) {
      idx.push(n); 
      saveIndex(idx);
    } 
    refreshVaults(n); 
  } 
};

$("vaultSelect").onchange = e => { currentVaultName = e.target.value; lock(); };

const setupToggle = (inId, btnId) => { 
  $(btnId).onclick = () => { 
    $(inId).type = $(inId).type === "password" ? "text" : "password"; 
    resetDeadline(); 
  }; 
};

setupToggle("master", "toggleMaster"); 
setupToggle("k2Value", "toggleK2");

// ============================================
// FUNGSI FORGOT PASSWORD - YANG PASTI BEKERJA
// ============================================
$("recoveryBtn").onclick = async () => {
  // Cek apakah tombol disabled
  if ($("recoveryBtn").disabled) {
    alert("Tombol Forgot Password tidak tersedia saat vault terbuka. Lock vault terlebih dahulu.");
    return;
  }
  
  if (!currentVaultName) {
    alert("Pilih vault terlebih dahulu!");
    return;
  }
  
  const envRaw = localStorage.getItem(getStorageKey(currentVaultName));
  if (!envRaw) {
    alert("Vault tidak ditemukan!");
    return;
  }
  
  const env = JSON.parse(envRaw);
  
  // Step 1: Minta recovery key
  const recoveryKey = prompt("Masukkan RECOVERY KEY yang Anda simpan saat membuat vault:");
  if (!recoveryKey || recoveryKey.trim() === "") return;
  
  try {
    // Verifikasi recovery key dengan hash
    const hash = await crypto.subtle.digest('SHA-256', enc.encode(recoveryKey.trim()));
    const recoveryHash = b64(new Uint8Array(hash));
    
    if (recoveryHash !== env.recovery_hash) {
      alert("❌ Recovery Key salah! Pastikan Anda memasukkan kode yang benar.");
      return;
    }
    
    alert("✅ Recovery Key benar! Sekarang atur password baru.");
    
    // Step 2: Minta master password baru
    const newMaster = prompt("Masukkan MASTER PASSWORD baru:");
    if (!newMaster || newMaster.trim() === "") {
      alert("Master password baru harus diisi!");
      return;
    }
    
    // Step 3: Minta nama kunci kedua baru
    const newK2Label = prompt("Masukkan NAMA KUNCI KEDUA baru (mis: PIN Rahasia):");
    if (!newK2Label || newK2Label.trim() === "") {
      alert("Nama kunci kedua harus diisi!");
      return;
    }
    
    // Step 4: Minta kunci kedua baru
    const newK2Value = prompt("Masukkan KUNCI KEDUA baru:");
    if (!newK2Value || newK2Value.trim() === "") {
      alert("Kunci kedua baru harus diisi!");
      return;
    }
    
    // Step 5: Konfirmasi
    if (!confirm(`Anda yakin ingin reset password?\n\nVault: ${currentVaultName}\nMaster Password: Akan diganti\nKunci Kedua: Akan diganti\n\nSemua data password akan tetap aman.`)) {
      return;
    }
    
    // ============================================
    // PROSES RESET PASSWORD YANG PASTI BEKERJA
    // ============================================
    
    // 1. Dekripsi master key lama dengan recovery key
    if (!env.recovery_master_key) {
      throw new Error("Vault ini dibuat tanpa sistem recovery yang benar. Tidak bisa reset password.");
    }
    
    const oldMasterData = await decryptWithRecoveryKey(env.recovery_master_key, recoveryKey.trim());
    
    // 2. Buat key LAMA untuk decrypt data vault
    const oldKey = await deriveKey(
      oldMasterData.masterPassword, 
      oldMasterData.secondKey, 
      unb64(env.salt), 
      env.iterations
    );
    
    // 3. Decrypt data vault dengan key LAMA
    const oldVaultData = await decryptJson(oldKey, env.payload);
    
    // 4. Buat key BARU dengan password baru
    const newKey = await deriveKey(
      newMaster.trim(), 
      newK2Value.trim(), 
      unb64(env.salt), 
      env.iterations
    );
    
    // 5. Enkripsi ulang data vault dengan key BARU
    const newPayload = await encryptJson(newKey, oldVaultData);
    
    // 6. Update recovery master key dengan data baru
    const newMasterKeyForRecovery = await encryptWithRecoveryKey({
      masterPassword: newMaster.trim(),
      secondKey: newK2Value.trim(),
      salt: Array.from(unb64(env.salt))
    }, recoveryKey.trim());
    
    // 7. Update semua data di localStorage
    env.payload = newPayload;
    env.recovery_master_key = newMasterKeyForRecovery;
    env.k2_label = newK2Label.trim();
    
    localStorage.setItem(getStorageKey(currentVaultName), JSON.stringify(env));
    
    alert(`✅ Password berhasil direset!\n\nVault: ${currentVaultName}\nData: ${oldVaultData.items.length} item password tetap aman\n\nSilakan login dengan password baru.`);
    
    // Reset form dan lock vault
    lock();
    $("k2Label").value = newK2Label.trim();
    
  } catch (error) {
    console.error("Recovery error:", error);
    alert(`❌ Gagal reset password!\n\nError: ${error.message}\n\nData TIDAK hilang. Silakan coba lagi.`);
  }
};

// ============================================
// Fungsi Generate Password
// ============================================
$("genBtn").onclick = () => {
  const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=[]{}|;:,.<>?";
  let password = "";
  for (let i = 0; i < 16; i++) {
    password += charset.charAt(Math.floor(Math.random() * charset.length));
  }
  $("pass").value = password;
  resetDeadline();
};

// Inisialisasi
refreshVaults();