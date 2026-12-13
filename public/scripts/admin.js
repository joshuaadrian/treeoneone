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
    detailUser: null,
  };

  function isUserSuspended(user) {
    return user.status === 'suspended' || user.status === 'banned';
  }

  function closeAdminMenus() {
    document.querySelectorAll('.too-admin-kebab__menu').forEach((m) => {
      m.hidden = true;
    });
  }

  function syncAdminVisibility() {
    const show = isAdminUser(state.user);
    const entry = $('#adminEntry');
    const bar = document.querySelector('.too-tabbar');
    if (entry) entry.hidden = !show;
    if (bar) bar.classList.remove('has-admin');
  }

  function createKebabMenu(items) {
    const wrap = document.createElement('div');
    wrap.className = 'too-admin-kebab';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'too-admin-kebab__btn';
    btn.setAttribute('aria-label', 'Actions');
    btn.setAttribute('aria-haspopup', 'true');
    btn.textContent = '⋮';
    const menu = document.createElement('div');
    menu.className = 'too-admin-kebab__menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');

    for (const item of items) {
      if (item === 'divider') {
        const div = document.createElement('div');
        div.className = 'too-admin-kebab__divider';
        div.setAttribute('role', 'separator');
        menu.appendChild(div);
        continue;
      }
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'too-admin-kebab__item';
      row.setAttribute('role', 'menuitem');
      row.textContent = item.label;
      if (item.danger) row.classList.add('is-danger');
      row.addEventListener('click', async (e) => {
        e.stopPropagation();
        menu.hidden = true;
        await item.onClick();
      });
      menu.appendChild(row);
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !menu.hidden;
      closeAdminMenus();
      menu.hidden = open;
    });

    wrap.append(btn, menu);
    return wrap;
  }

  function userStatusTags(user) {
    const tags = [];
    if (user.role !== 'user') {
      tags.push(`<span class="too-admin-tag">${escapeHtml(user.role)}</span>`);
    }
    if (isUserSuspended(user)) {
      tags.push('<span class="too-admin-tag too-admin-tag--warn">SUSPENDED</span>');
    } else if (user.status !== 'active') {
      tags.push(`<span class="too-admin-tag">${escapeHtml(user.status)}</span>`);
    }
    return tags.join(' ');
  }

  function buildUserMenuItems(user) {
    const isSelf = user.id === state.user?.id;
    const canRole = state.user?.role === 'super_admin' && user.role !== 'super_admin' && !isSelf;
    const canStatus =
      !isSelf &&
      user.role !== 'super_admin' &&
      (state.user?.role === 'super_admin' || user.role === 'user');
    const canDelete = !isSelf && user.role !== 'super_admin';
    const items = [];

    items.push({
      label: 'View details',
      onClick: () => openUserDetail(user),
    });

    if (state.user?.role === 'super_admin' && user.avatarUrl) {
      items.push({
        label: 'Remove avatar',
        onClick: async () => {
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
        },
      });
    }

    if (canRole) {
      if (user.role === 'user') {
        items.push({
          label: 'Make admin',
          onClick: () => patchUser(user.id, { role: 'admin' }),
        });
      } else if (user.role === 'admin') {
        items.push({
          label: 'Demote',
          onClick: () => patchUser(user.id, { role: 'user' }),
        });
      }
    }

    if (canStatus || canDelete) {
      items.push('divider');
    }

    if (canStatus) {
      if (!isUserSuspended(user)) {
        items.push({
          label: 'Suspend',
          onClick: () => patchUser(user.id, { status: 'suspended' }),
        });
      } else {
        items.push({
          label: 'Reactivate',
          onClick: () => patchUser(user.id, { status: 'active' }),
        });
      }
    }

    if (canDelete) {
      items.push({
        label: 'Delete',
        danger: true,
        onClick: () => deleteUser(user),
      });
    }

    return items;
  }

  function openUserDetail(user) {
    adminState.detailUser = user;
    const sheet = $('#adminUserSheet');
    const body = $('#adminUserSheetBody');
    const title = $('#adminUserSheetTitle');
    if (!sheet || !body) return;

    if (title) title.textContent = user.email;

    const isSelf = user.id === state.user?.id;
    const canStatus =
      !isSelf &&
      user.role !== 'super_admin' &&
      (state.user?.role === 'super_admin' || user.role === 'user');
    const canDelete = !isSelf && user.role !== 'super_admin';

    body.innerHTML = `
      <div class="too-admin-detail__hero">
        ${
          user.avatarUrl
            ? `<img class="too-admin-detail__avatar" src="${escapeHtml(user.avatarUrl)}" alt="">`
            : ''
        }
        <div>
          <p class="too-admin-detail__email">${escapeHtml(user.email)}</p>
          ${
            user.name
              ? `<p class="too-hint">${escapeHtml(user.name)}</p>`
              : ''
          }
          <p class="too-admin-detail__tags">${userStatusTags(user)}</p>
        </div>
      </div>
      <dl class="too-admin-detail__stats">
        <div><dt>Posts</dt><dd>${user.spotsCreated}</dd></div>
        <div><dt>Trims</dt><dd>${user.spotsTrimmed ?? '—'}</dd></div>
        <div><dt>Last active</dt><dd>${escapeHtml(formatLastActive(user.lastActiveAt) || '—')}</dd></div>
        <div><dt>Joined</dt><dd>${escapeHtml(formatDate(user.createdAt) || '—')}</dd></div>
      </dl>
      ${
        isSelf
          ? '<p class="too-hint">That’s you — manage via SUPER_ADMIN_EMAILS if needed.</p>'
          : ''
      }
      <div class="too-admin-danger" ${
        !canStatus && !canDelete ? 'hidden' : ''
      }>
        <h3 class="too-admin-danger__title">Danger zone</h3>
        <div class="too-admin-danger__actions" id="adminUserDangerActions"></div>
      </div>
    `;

    const danger = body.querySelector('#adminUserDangerActions');
    if (danger && canStatus) {
      if (!isUserSuspended(user)) {
        danger.append(
          dangerBtn('Suspend user', () => patchUser(user.id, { status: 'suspended' }))
        );
      } else {
        danger.append(
          dangerBtn('Reactivate user', () => patchUser(user.id, { status: 'active' }), false)
        );
      }
    }
    if (danger && canDelete) {
      danger.append(
        dangerBtn('Delete user', () => deleteUser(user), true)
      );
    }

    sheet.hidden = false;
    sheet.querySelector('.too-admin-detail__panel')?.focus();
  }

  function closeUserDetail() {
    const sheet = $('#adminUserSheet');
    if (sheet) sheet.hidden = true;
    adminState.detailUser = null;
  }

  function dangerBtn(label, onClick, isDelete = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `too-btn too-btn--block ${isDelete ? 'too-btn--danger' : 'too-btn--outline'}`;
    btn.textContent = label;
    btn.addEventListener('click', async () => {
      await onClick();
      closeUserDetail();
    });
    return btn;
  }

  async function loadUsers() {
    const params = new URLSearchParams({ limit: '50' });
    if (adminState.userQ) params.set('q', adminState.userQ);
    const data = await api(`/api/admin/users?${params}`);
    const list = $('#adminUserList');
    list.innerHTML = '';
    for (const user of data.users) {
      const li = document.createElement('li');
      li.className = 'too-admin-item too-admin-item--row';
      const isSelf = user.id === state.user?.id;

      li.innerHTML = `
        <div class="too-admin-item__main">
          <div class="too-admin-item__title">${
            user.avatarUrl
              ? `<img class="too-admin-avatar" src="${escapeHtml(user.avatarUrl)}" alt="">`
              : ''
          }${escapeHtml(user.email)}</div>
          <div class="too-admin-item__meta">
            ${userStatusTags(user)}
            · ${user.spotsCreated} posts · last ${formatLastActive(user.lastActiveAt) || '—'}
          </div>
          ${
            isSelf
              ? '<p class="too-hint too-admin-item__self">That’s you</p>'
              : ''
          }
        </div>
      `;

      const menuItems = buildUserMenuItems(user);
      if (menuItems.length) {
        li.appendChild(createKebabMenu(menuItems));
      }

      list.appendChild(li);
    }

    if (adminState.detailUser) {
      const fresh = data.users.find((u) => u.id === adminState.detailUser.id);
      if (fresh) openUserDetail(fresh);
      else closeUserDetail();
    }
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
      closeUserDetail();
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Delete failed');
    }
  }

  function buildSpotMenuItems(spot) {
    const items = [];

    if (spot.status === 'needs_trimming') {
      items.push({
        label: 'Mark trimmed',
        onClick: async () => {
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
        },
      });
    } else {
      items.push({
        label: 'Reopen',
        onClick: async () => {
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
        },
      });
    }

    items.push({
      label: 'Edit address',
      onClick: async () => {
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
      },
    });

    items.push('divider');
    items.push({
      label: 'Delete',
      danger: true,
      onClick: async () => {
        if (!confirm('Delete this spot and all its photos from R2?')) return;
        try {
          await api(`/api/admin/spots/${spot.id}`, { method: 'DELETE' });
          toast('Spot deleted');
          await Promise.all([loadSpots(), refreshUsage()]);
        } catch (err) {
          toast(err.message || 'Delete failed');
        }
      },
    });

    return items;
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
      li.className = 'too-admin-item too-admin-item--row too-admin-item--spot';
      const who = spot.createdBy?.email || 'unknown';
      const trimmer = spot.trimmedBy?.email || '';
      const statusClass =
        spot.status === 'needs_trimming'
          ? 'too-admin-tag too-admin-tag--warn'
          : 'too-admin-tag';

      li.innerHTML = `
        <div class="too-admin-item__main">
          <div class="too-admin-item__title">${escapeHtml(spot.address)}</div>
          <div class="too-admin-item__meta">
            <span class="${statusClass}">${escapeHtml(spot.status)}</span>
            · by ${escapeHtml(who)}
            ${trimmer ? ` · trimmed by ${escapeHtml(trimmer)}` : ''}
            · ${formatDate(spot.createdAt)}
          </div>
          ${spot.description ? `<p class="too-admin-item__desc">${escapeHtml(spot.description)}</p>` : ''}
          <div class="too-admin-photos"></div>
        </div>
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

      li.appendChild(createKebabMenu(buildSpotMenuItems(spot)));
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
        $('#adminUsageOps').textContent = `${u.ops.yearMonth} — R2 writes ${u.ops.classA.used}/${u.ops.classA.cap}, reads ${u.ops.classB.used}/${u.ops.classB.cap}`;
      }
      const emailEl = $('#adminUsageEmail');
      if (emailEl && u.email) {
        emailEl.textContent = `Email today (CT ${u.email.day}): ${u.email.used}/${u.email.cap} sent — last ${u.email.authReserve} reserved for sign-in links (${u.email.authRemaining} auth remaining)`;
      }
      const pushEl = $('#adminUsagePush');
      if (pushEl && u.push) {
        pushEl.textContent = `Push today (CT ${u.push.day}): ${u.push.used}/${u.push.cap} sends`;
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
        li.className = 'too-admin-item too-admin-item--audit';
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
      await loadUsageTab();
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

    document.addEventListener('click', () => closeAdminMenus());

    document.querySelectorAll('[data-close-admin-user]').forEach((el) => {
      el.addEventListener('click', () => closeUserDetail());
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