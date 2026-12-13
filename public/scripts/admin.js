export function isAdminUser(user) {
  return user && (user.role === 'admin' || user.role === 'super_admin');
}

export function createAdminController({
  api,
  toast,
  formatDate,
  formatRelative,
  escapeHtml,
  state,
  refreshUsage,
  $,
}) {
  const formatLastActive = formatRelative || formatDate;
  const adminState = {
    tab: 'users',
    userQ: '',
    spotQ: '',
    spotFilter: 'all',
  };

  function syncAdminVisibility() {
    const show = isAdminUser(state.user);
    const tab = $('#adminTab');
    const entry = $('#adminEntry');
    const bar = document.querySelector('.too-tabbar');
    if (tab) tab.hidden = !show;
    if (entry) entry.hidden = !show;
    if (bar) bar.classList.toggle('has-admin', show);
  }

  async function loadUsers() {
    const params = new URLSearchParams({ limit: '50' });
    if (adminState.userQ) params.set('q', adminState.userQ);
    const data = await api(`/api/admin/users?${params}`);
    const list = $('#adminUserList');
    list.innerHTML = '';
    for (const user of data.users) {
      const li = document.createElement('li');
      li.className = 'too-admin-item';
      const isSelf = user.id === state.user?.id;
      const canRole = state.user?.role === 'super_admin' && user.role !== 'super_admin' && !isSelf;
      const canStatus =
        !isSelf &&
        user.role !== 'super_admin' &&
        (state.user?.role === 'super_admin' || user.role === 'user');
      li.innerHTML = `
        <div class="too-admin-item__title">${
          user.avatarUrl
            ? `<img class="too-admin-avatar" src="${escapeHtml(user.avatarUrl)}" alt="">`
            : ''
        }${escapeHtml(user.email)}</div>
        <div class="too-admin-item__meta">
          ${escapeHtml(user.role)} · ${escapeHtml(user.status)}
          · ${user.spotsCreated} posts · last ${formatLastActive(user.lastActiveAt) || '—'}
        </div>
        <div class="too-admin-actions"></div>
      `;
      const actions = li.querySelector('.too-admin-actions');

      if (state.user?.role === 'super_admin' && user.avatarUrl) {
        actions.append(
          actionBtn('Remove avatar', async () => {
            if (!confirm(`Remove avatar for ${user.email}?`)) return;
            try {
              await api(`/api/admin/users/${user.id}`, {
                method: 'PATCH',
                body: { removeAvatar: true },
              });
              toast('Avatar removed');
              await loadUsers();
            } catch (err) {
              toast(err.message || 'Failed');
            }
          }, true)
        );
      }

      if (canStatus) {
        if (user.status === 'active') {
          actions.append(
            actionBtn('Suspend', () => patchUser(user.id, { status: 'suspended' })),
            actionBtn('Ban', () => patchUser(user.id, { status: 'banned' }), true)
          );
        } else {
          actions.append(actionBtn('Reactivate', () => patchUser(user.id, { status: 'active' })));
        }
      }

      if (canRole) {
        if (user.role === 'user') {
          actions.append(actionBtn('Make admin', () => patchUser(user.id, { role: 'admin' })));
        } else if (user.role === 'admin') {
          actions.append(actionBtn('Demote', () => patchUser(user.id, { role: 'user' })));
        }
      }

      if (!isSelf && user.role !== 'super_admin') {
        actions.append(actionBtn('Delete', () => deleteUser(user), true));
      }
      if (isSelf) {
        const note = document.createElement('div');
        note.className = 'too-hint';
        note.textContent = 'That’s you — manage via SUPER_ADMIN_EMAILS if needed.';
        actions.appendChild(note);
      }

      list.appendChild(li);
    }
  }

  function actionBtn(label, onClick, danger = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    if (danger) btn.classList.add('is-danger');
    btn.addEventListener('click', onClick);
    return btn;
  }

  async function patchUser(id, body) {
    try {
      await api(`/api/admin/users/${id}`, { method: 'PATCH', body });
      toast('User updated');
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Update failed');
    }
  }

  async function deleteUser(user) {
    if (
      !confirm(
        `Delete ${user.email}? Their spots stay on the map (authorship cleared). Pending uploads are removed.`
      )
    ) {
      return;
    }
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
      toast('User deleted');
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Delete failed');
    }
  }

  async function loadSpots() {
    const params = new URLSearchParams({ limit: '50' });
    if (adminState.spotQ) params.set('q', adminState.spotQ);
    if (adminState.spotFilter !== 'all') params.set('status', adminState.spotFilter);
    const data = await api(`/api/admin/spots?${params}`);
    const list = $('#adminSpotList');
    list.innerHTML = '';
    for (const spot of data.spots) {
      const li = document.createElement('li');
      li.className = 'too-admin-item';
      const who = spot.createdBy?.email || 'unknown';
      const trimmer = spot.trimmedBy?.email || '';
      li.innerHTML = `
        <div class="too-admin-item__title">${escapeHtml(spot.address)}</div>
        <div class="too-admin-item__meta">
          ${escapeHtml(spot.status)} · by ${escapeHtml(who)}
          ${trimmer ? ` · trimmed by ${escapeHtml(trimmer)}` : ''}
          · ${formatDate(spot.createdAt)}
        </div>
        ${spot.description ? `<div>${escapeHtml(spot.description)}</div>` : ''}
        <div class="too-admin-photos"></div>
        <div class="too-admin-actions"></div>
      `;
      const photos = li.querySelector('.too-admin-photos');
      for (const photo of spot.photos || []) {
        const fig = document.createElement('figure');
        fig.innerHTML = `<img src="${photo.url}" alt="${photo.kind}"><button type="button" aria-label="Delete photo">×</button>`;
        fig.querySelector('button').addEventListener('click', async () => {
          if (!confirm('Delete this photo from R2?')) return;
          try {
            await api(`/api/admin/photos/${photo.id}`, { method: 'DELETE' });
            toast('Photo deleted');
            await Promise.all([loadSpots(), refreshUsage()]);
          } catch (err) {
            toast(err.message || 'Photo delete failed');
          }
        });
        photos.appendChild(fig);
      }

      const actions = li.querySelector('.too-admin-actions');
      actions.append(
        actionBtn('Edit address', async () => {
          const next = prompt('Address', spot.address);
          if (next == null || !next.trim()) return;
          try {
            await api(`/api/admin/spots/${spot.id}`, {
              method: 'PATCH',
              body: { address: next.trim() },
            });
            toast('Spot updated');
            await loadSpots();
          } catch (err) {
            toast(err.message || 'Update failed');
          }
        })
      );

      if (spot.status === 'needs_trimming') {
        actions.append(
          actionBtn('Mark trimmed', async () => {
            try {
              await api(`/api/admin/spots/${spot.id}`, {
                method: 'PATCH',
                body: { status: 'trimmed' },
              });
              toast('Marked trimmed');
              await loadSpots();
            } catch (err) {
              toast(err.message || 'Failed');
            }
          })
        );
      } else {
        actions.append(
          actionBtn('Reopen', async () => {
            try {
              await api(`/api/admin/spots/${spot.id}`, {
                method: 'PATCH',
                body: { status: 'needs_trimming' },
              });
              toast('Reopened');
              await loadSpots();
            } catch (err) {
              toast(err.message || 'Failed');
            }
          })
        );
      }

      actions.append(
        actionBtn(
          'Delete spot',
          async () => {
            if (!confirm('Delete this spot and all its photos from R2?')) return;
            try {
              await api(`/api/admin/spots/${spot.id}`, { method: 'DELETE' });
              toast('Spot deleted');
              await Promise.all([loadSpots(), refreshUsage()]);
            } catch (err) {
              toast(err.message || 'Delete failed');
            }
          },
          true
        )
      );

      list.appendChild(li);
    }
  }

  async function loadUsageTab() {
    await refreshUsage();
    const u = state.usage;
    if (u?.storage) {
      const pct = Math.min(100, u.storage.percent || 0);
      const bar = $('#adminUsageBar');
      if (bar) bar.style.width = `${pct}%`;
      $('#adminUsageStorage').textContent = `Storage: ${u.storage.usedLabel} / ${u.storage.capLabel} (${pct}%)`;
      if (u.ops) {
        $('#adminUsageOps').textContent = `${u.ops.yearMonth} — writes ${u.ops.classA.used}/${u.ops.classA.cap}, reads ${u.ops.classB.used}/${u.ops.classB.cap}`;
      }
      const emailEl = $('#adminUsageEmail');
      if (emailEl && u.email) {
        emailEl.textContent = `Email today (CT ${u.email.day}): ${u.email.used}/${u.email.cap} sent — last ${u.email.authReserve} reserved for sign-in links (${u.email.authRemaining} auth remaining)`;
      }
    }

    const pushTest = $('#adminPushTest');
    if (pushTest) pushTest.hidden = state.user?.role !== 'super_admin';

    try {
      const { entries } = await api('/api/admin/audit?limit=30');
      const list = $('#adminAuditList');
      list.innerHTML = '';
      for (const entry of entries) {
        const li = document.createElement('li');
        li.className = 'too-admin-item';
        li.innerHTML = `
          <div class="too-admin-item__title">${escapeHtml(entry.action)}</div>
          <div class="too-admin-item__meta">
            ${formatDate(entry.createdAt)} · ${escapeHtml(entry.actor?.email || 'system')}
            ${entry.targetType ? ` · ${escapeHtml(entry.targetType)} ${escapeHtml(entry.targetId || '')}` : ''}
          </div>
        `;
        list.appendChild(li);
      }
    } catch (err) {
      toast(err.message || 'Could not load audit log');
    }
  }

  async function sendTestPush() {
    if (state.user?.role !== 'super_admin') return;
    const btn = $('#adminPushTestBtn');
    const status = $('#adminPushTestStatus');
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Sending…';
    try {
      const data = await api('/api/admin/push-test', { method: 'POST', body: {} });
      if (status) status.textContent = data.message || 'Test push sent.';
      toast(data.message || 'Test push sent');
    } catch (err) {
      if (status) status.textContent = err.message || 'Test push failed';
      toast(err.message || 'Test push failed');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function showAdminTab(name) {
    adminState.tab = name;
    document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.adminTab === name);
    });
    $('#adminUsers').hidden = name !== 'users';
    $('#adminSpots').hidden = name !== 'spots';
    $('#adminUsage').hidden = name !== 'usage';
  }

  async function onEnterAdmin() {
    if (!isAdminUser(state.user)) {
      toast('Admin only');
      return;
    }
    showAdminTab(adminState.tab);
    if (adminState.tab === 'users') await loadUsers();
    if (adminState.tab === 'spots') await loadSpots();
    if (adminState.tab === 'usage') await loadUsageTab();
  }

  function wireAdmin() {
    document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAdminTab(btn.dataset.adminTab);
        if (btn.dataset.adminTab === 'users') await loadUsers();
        if (btn.dataset.adminTab === 'spots') await loadSpots();
        if (btn.dataset.adminTab === 'usage') await loadUsageTab();
      });
    });

    let ut;
    $('#adminUserSearch')?.addEventListener('input', (e) => {
      clearTimeout(ut);
      ut = setTimeout(async () => {
        adminState.userQ = e.target.value.trim();
        await loadUsers();
      }, 250);
    });

    let st;
    $('#adminSpotSearch')?.addEventListener('input', (e) => {
      clearTimeout(st);
      st = setTimeout(async () => {
        adminState.spotQ = e.target.value.trim();
        await loadSpots();
      }, 250);
    });

    document.querySelectorAll('[data-admin-spot-filter]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        document.querySelectorAll('[data-admin-spot-filter]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        adminState.spotFilter = btn.dataset.adminSpotFilter;
        await loadSpots();
      });
    });

    $('#adminPushTestBtn')?.addEventListener('click', () => {
      sendTestPush();
    });
  }

  return { syncAdminVisibility, wireAdmin, onEnterAdmin, isAdminUser };
}
