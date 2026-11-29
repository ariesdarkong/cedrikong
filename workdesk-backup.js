
/* =========================================
   WORKDESK - COMPLETE BACKUP SYSTEM
   Dashboard + Notes + Note Attachments
========================================= */

(function () {
    'use strict';

    const DASHBOARD_KEY = 'workdesk_dashboard_v1';
    const NOTES_KEY = 'workdesk_notes_v1';
    const DB_NAME = 'WorkDeskNotesDB';
    const DB_VERSION = 2;
    const STORE_NAME = 'attachments';

    function showMessage(message) {
        if (typeof window.toast === 'function') {
            window.toast(message);
        } else {
            alert(message);
        }
    }

    function openAttachmentDB() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                reject(new Error('IndexedDB is not supported.'));
                return;
            }

            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);

            request.onupgradeneeded = event => {
                const db = event.target.result;

                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, {
                        keyPath: 'id'
                    });

                    store.createIndex('noteId', 'noteId', {
                        unique: false
                    });
                }
            };
        });
    }

    function requestToPromise(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function blobToDataURL(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    function dataURLToBlob(dataUrl, type) {
        const parts = dataUrl.split(',');
        const match = parts[0].match(/:(.*?);/);
        const mime = type || (match ? match[1] : 'application/octet-stream');
        const binary = atob(parts[1]);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        return new Blob([bytes], { type: mime });
    }

    async function getAllAttachments() {
        const db = await openAttachmentDB();

        try {
            const transaction = db.transaction(STORE_NAME, 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const records = await requestToPromise(store.getAll());
            const attachments = [];

            for (const record of records) {
                const blob = record.blob || record.file || record.data;

                if (!(blob instanceof Blob)) {
                    console.warn('Skipped attachment:', record.name || record.id);
                    continue;
                }

                attachments.push({
                    id: record.id,
                    noteId: record.noteId,
                    name: record.name || 'attachment',
                    type: record.type || blob.type || 'application/octet-stream',
                    size: blob.size,
                    created: record.created || Date.now(),
                    dataUrl: await blobToDataURL(blob)
                });
            }

            return attachments;
        } finally {
            db.close();
        }
    }

    async function replaceAllAttachments(attachments) {
        const db = await openAttachmentDB();

        try {
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(STORE_NAME, 'readwrite');
                const store = transaction.objectStore(STORE_NAME);

                store.clear();

                for (const item of attachments) {
                    if (!item || !item.id || !item.dataUrl) continue;

                    const blob = dataURLToBlob(item.dataUrl, item.type);

                    store.put({
                        id: item.id,
                        noteId: item.noteId,
                        name: item.name || 'attachment',
                        type: item.type || blob.type,
                        size: blob.size,
                        created: item.created || Date.now(),
                        blob
                    });
                }

                transaction.oncomplete = resolve;
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        } finally {
            db.close();
        }
    }

    async function clearAllAttachments() {
        const db = await openAttachmentDB();

        try {
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(STORE_NAME, 'readwrite');

                transaction.objectStore(STORE_NAME).clear();

                transaction.oncomplete = resolve;
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        } finally {
            db.close();
        }
    }

    function downloadJSON(data) {
        const blob = new Blob(
            [JSON.stringify(data, null, 2)],
            { type: 'application/json' }
        );

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        link.href = url;
        link.download = 'workdesk-complete-backup-' +
            new Date().toISOString().slice(0, 10) + '.json';

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    /* EXPORT COMPLETE WORKDESK BACKUP */

    window.exportData = async function () {
        try {
            // Save any pending Notes editor changes first.
            if (typeof window.flushWorkDeskNoteSave === 'function') {
                window.flushWorkDeskNoteSave();
            }

            const dashboard = JSON.parse(
                localStorage.getItem(DASHBOARD_KEY) || '{}'
            );

            const notes = JSON.parse(
                localStorage.getItem(NOTES_KEY) || '[]'
            );

            if (
                !Array.isArray(dashboard.links) ||
                !Array.isArray(dashboard.cards)
            ) {
                throw new Error('Dashboard data could not be read.');
            }

            const attachments = await getAllAttachments();

            const backup = {
                app: 'WorkDesk',
                backupVersion: 2,
                exportedAt: new Date().toISOString(),
                dashboard,
                notes,
                attachments
            };

            downloadJSON(backup);
            showMessage('Complete WorkDesk backup exported ✓');

        } catch (error) {
            console.error('WorkDesk export error:', error);
            alert('Backup export failed: ' + error.message);
        }
    };

    /* IMPORT COMPLETE OR OLDER BACKUPS */

    window.importData = function (event) {
        const file = event.target.files && event.target.files[0];

        if (!file) return;

        const reader = new FileReader();

        reader.onload = async function () {
            try {
                const imported = JSON.parse(reader.result);

                let dashboard;
                let notes = [];
                let attachments = [];
                let completeBackup = false;

                if (
                    imported &&
                    imported.app === 'WorkDesk' &&
                    imported.backupVersion >= 2 &&
                    imported.dashboard
                ) {
                    dashboard = imported.dashboard;
                    notes = Array.isArray(imported.notes)
                        ? imported.notes
                        : [];

                    attachments = Array.isArray(imported.attachments)
                        ? imported.attachments
                        : [];

                    completeBackup = true;
                } else {
                    dashboard = imported;
                }

                if (
                    !dashboard ||
                    !Array.isArray(dashboard.links) ||
                    !Array.isArray(dashboard.cards) ||
                    !dashboard.settings
                ) {
                    throw new Error('This is not a valid WorkDesk backup.');
                }

                dashboard.spiels = Array.isArray(dashboard.spiels)
                    ? dashboard.spiels
                    : [];

                const message = completeBackup
                    ? 'Restore this complete backup? Your current dashboard, notes, and attachments will be replaced.'
                    : 'This is an older dashboard-only backup. Your current Notes and attachments will remain unchanged. Continue?';

                if (!confirm(message)) return;

                if (completeBackup) {
                    // Restore attachments first, then the associated Notes.
                    await replaceAllAttachments(attachments);

                    localStorage.setItem(
                        NOTES_KEY,
                        JSON.stringify(notes)
                    );
                }

                localStorage.setItem(
                    DASHBOARD_KEY,
                    JSON.stringify(dashboard)
                );

                showMessage('Backup restored successfully ✓');

                setTimeout(() => window.location.reload(), 500);

            } catch (error) {
                console.error('WorkDesk import error:', error);
                alert('Could not restore backup: ' + error.message);
            } finally {
                event.target.value = '';
            }
        };

        reader.onerror = function () {
            alert('Could not read the selected backup file.');
            event.target.value = '';
        };

        reader.readAsText(file);
    };

    /* RESET ALL WORKDESK DATA */

    window.clearData = async function () {
        const confirmed = confirm(
            'This will permanently delete all WorkDesk dashboard data, Notes, and saved note attachments from this browser. This cannot be undone. Continue?'
        );

        if (!confirmed) return;

        try {
            localStorage.removeItem(DASHBOARD_KEY);
            localStorage.removeItem(NOTES_KEY);

            await clearAllAttachments();

            showMessage('All WorkDesk data cleared');

            setTimeout(() => window.location.reload(), 500);

        } catch (error) {
            console.error('WorkDesk reset error:', error);
            alert('Some data could not be cleared: ' + error.message);
        }
    };

})();
