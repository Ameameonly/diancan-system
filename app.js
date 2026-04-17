// Global State
let localCart = [];
const API_BASE_URL = 'http://127.0.0.1:8000';
const USER_STORAGE_KEY = 'coupleMenuCurrentUser';
const ORDER_ALERT_STORAGE_KEY = 'coupleMenuLastSeenOrderId';
const POLL_INTERVAL_MS = 15000;
const VALID_USERS = ['杨先生', '颜女士'];
let currentImageBase64 = '';
let currentCategory = '全部';
let menuDishes = [];
let currentUser = '';
let latestOrders = [];
let orderPollingTimer = null;
let activeToastTimer = null;

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}

function encodeInlineArg(value) {
    return encodeURIComponent(String(value ?? '')).replace(/'/g, '%27');
}

function getDishKey(dish) {
    return String(dish.id ?? dish.name ?? '');
}

function getDishImageUrl(imageUrl) {
    const value = String(imageUrl || '');
    if (
        value.startsWith('data:image/') ||
        value.startsWith('http://') ||
        value.startsWith('https://')
    ) {
        return value;
    }
    return 'https://img.icons8.com/bubbles/200/restaurant.png';
}

function getCurrentUserLabel() {
    return currentUser || '未登录';
}

function getOtherUserName() {
    return VALID_USERS.find(user => user !== currentUser) || '对方';
}

function isValidUser(userName) {
    return VALID_USERS.includes(userName);
}

function getStoredLastSeenOrderId() {
    return Number(localStorage.getItem(ORDER_ALERT_STORAGE_KEY) || 0);
}

function setStoredLastSeenOrderId(orderId) {
    const numericId = Number(orderId || 0);
    if (numericId > 0) {
        localStorage.setItem(ORDER_ALERT_STORAGE_KEY, String(numericId));
    }
}

function showToast(message) {
    const toast = document.getElementById('order-toast');
    if (!toast) return;

    toast.textContent = message;
    toast.classList.add('show');

    if (activeToastTimer) {
        clearTimeout(activeToastTimer);
    }

    activeToastTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 3200);
}

function syncUserUI() {
    const loginOverlay = document.getElementById('login-overlay');
    const app = document.getElementById('app');
    const userName = document.getElementById('current-user-name');
    const userHint = document.getElementById('current-user-hint');

    if (loginOverlay) {
        loginOverlay.classList.toggle('hidden', Boolean(currentUser));
    }

    if (app) {
        app.classList.toggle('app-disabled', !currentUser);
    }

    if (userName) {
        userName.textContent = getCurrentUserLabel();
    }

    if (userHint) {
        userHint.textContent = currentUser
            ? `下单后会提醒${getOtherUserName()}`
            : '请选择当前使用者';
    }
}

function stopOrderPolling() {
    if (orderPollingTimer) {
        clearInterval(orderPollingTimer);
        orderPollingTimer = null;
    }
}

function startOrderPolling() {
    stopOrderPolling();
    if (!currentUser) return;

    orderPollingTimer = setInterval(() => {
        fetchOrderHistory({ silent: true });
    }, POLL_INTERVAL_MS);
}

function setCurrentUser(userName) {
    if (!isValidUser(userName)) return;

    currentUser = userName;
    localStorage.setItem(USER_STORAGE_KEY, userName);
    syncUserUI();

    if (latestOrders.length > 0) {
        setStoredLastSeenOrderId(latestOrders[0].id);
    }

    fetchOrderHistory({ silent: true });
    startOrderPolling();
}

function switchUser() {
    localStorage.removeItem(USER_STORAGE_KEY);
    currentUser = '';
    syncUserUI();
    stopOrderPolling();
    showToast('已退出当前身份，请重新选择');
}

function restoreCurrentUser() {
    const storedUser = localStorage.getItem(USER_STORAGE_KEY) || '';
    if (isValidUser(storedUser)) {
        currentUser = storedUser;
    }
    syncUserUI();
}

function handleLoginSelection(encodedUser) {
    setCurrentUser(decodeURIComponent(encodedUser));
}

function switchTab(sectionId) {
    if (!currentUser && sectionId !== 'menu-section') {
        showToast('请先选择当前使用者');
        return;
    }

    document.querySelectorAll('.page-section').forEach(section => {
        section.classList.remove('active');
    });

    const targetSection = document.getElementById(sectionId);
    if (targetSection) {
        targetSection.classList.add('active');
    }

    document.querySelectorAll('.tab-item').forEach(button => {
        button.classList.remove('active');
        if (button.getAttribute('onclick').includes(sectionId)) {
            button.classList.add('active');
        }
    });

    if (sectionId === 'menu-section') {
        fetchMenu();
        renderCart();
    }

    if (sectionId === 'order-section') {
        fetchOrderHistory();
    }
}

async function fetchMenu() {
    const menuList = document.getElementById('menu-list');
    try {
        const response = await fetch(`${API_BASE_URL}/api/dishes?t=${Date.now()}`);
        if (!response.ok) throw new Error('Network response was not ok');
        const data = await response.json();

        const dishes = Array.isArray(data) ? data : (data.dishes || []);
        menuDishes = dishes.map(dish => ({
            ...dish,
            category: dish.category || '未分类'
        }));

        renderCategoryTabs(menuDishes);
        renderMenu(menuDishes);
    } catch (err) {
        console.error('Fetch menu error:', err);
        menuList.innerHTML = '<div class="loading-state">💔 无法获取菜单，请检查后端</div>';
    }
}

function renderCategoryTabs(dishes) {
    const tabs = document.getElementById('menu-category-tabs');
    if (!tabs) return;

    const categories = ['全部', ...new Set(dishes.map(dish => dish.category || '未分类'))];
    if (!categories.includes(currentCategory)) {
        currentCategory = '全部';
    }

    tabs.innerHTML = categories.map(category => {
        const encodedCategory = encodeURIComponent(category);
        const activeClass = category === currentCategory ? 'active' : '';
        return `
            <button
                class="category-chip ${activeClass}"
                onclick="selectCategory(decodeURIComponent('${encodedCategory}'))"
            >${escapeHtml(category)}</button>
        `;
    }).join('');
}

function selectCategory(category) {
    currentCategory = category;
    renderCategoryTabs(menuDishes);
    renderMenu(menuDishes);
}

function renderMenu(dishes) {
    const menuList = document.getElementById('menu-list');
    if (!dishes || dishes.length === 0) {
        menuList.innerHTML = '<div class="loading-state">🍰 菜单空空如也，去厨房添加吧</div>';
        return;
    }

    const filteredDishes = currentCategory === '全部'
        ? dishes
        : dishes.filter(dish => (dish.category || '未分类') === currentCategory);

    if (filteredDishes.length === 0) {
        menuList.innerHTML = '<div class="loading-state">这个分类下还没有菜品</div>';
        return;
    }

    menuList.innerHTML = filteredDishes.map(dish => {
        const dishId = getDishKey(dish);
        const safeName = escapeHtml(dish.name || '未命名菜品');
        const safeCategory = escapeHtml(dish.category || '未分类');
        const safeDescription = escapeHtml(dish.description || '这道菜还没有故事...');
        const imageUrl = getDishImageUrl(dish.image_base64);
        return `
            <div class="dish-card" data-id="${escapeHtml(dishId)}">
                <div class="dish-image" style="background-image: url('${imageUrl}')"></div>
                <div class="dish-info">
                    <span class="dish-category-badge">${safeCategory}</span>
                    <h3>${safeName}</h3>
                    <p>${safeDescription}</p>
                </div>
                <button class="add-btn" onclick="addToCart('${encodeInlineArg(dishId)}', '${encodeInlineArg(dish.name || '未命名菜品')}')">+</button>
            </div>
        `;
    }).join('');
}

function addToCart(encodedId, encodedName) {
    const id = decodeURIComponent(encodedId);
    const name = decodeURIComponent(encodedName);
    const existingItem = localCart.find(item => item.id === id);

    if (existingItem) {
        existingItem.quantity += 1;
    } else {
        localCart.push({
            id: id,
            name: name,
            quantity: 1
        });
    }

    updateCartBadge();
    renderCart();

    const badge = document.getElementById('cart-badge');
    if (badge) {
        badge.classList.remove('pop-animation');
        void badge.offsetWidth;
        badge.classList.add('pop-animation');
    }
}

function updateCartBadge() {
    const badge = document.getElementById('cart-badge');
    if (!badge) return;

    const totalCount = localCart.reduce((sum, item) => sum + item.quantity, 0);

    if (totalCount > 0) {
        badge.textContent = totalCount > 99 ? '99+' : totalCount;
        badge.style.display = 'block';
    } else {
        badge.style.display = 'none';
    }
}

function renderCart() {
    const cartArea = document.getElementById('menu-cart-area');
    if (!cartArea) return;

    if (!currentUser) {
        cartArea.innerHTML = '<div class="empty-state">请先选择杨先生或颜女士，再开始下单</div>';
        return;
    }

    if (localCart.length === 0) {
        cartArea.innerHTML = '<div class="empty-state">购物车空空如也</div>';
        return;
    }

    const totalCount = localCart.reduce((sum, item) => sum + item.quantity, 0);
    let html = `<div class="cart-summary">${escapeHtml(currentUser)}已选 <strong>${totalCount}</strong> 份菜品</div>`;
    html += '<div class="order-list">';

    localCart.forEach(item => {
        html += `
            <div class="order-item">
                <div class="item-info">
                    <span class="item-name">${escapeHtml(item.name)}</span>
                </div>
                <div class="quantity-controls">
                    <button class="qty-btn" onclick="updateQuantity('${encodeInlineArg(item.id)}', -1)">-</button>
                    <span class="qty-value">${item.quantity}</span>
                    <button class="qty-btn" onclick="updateQuantity('${encodeInlineArg(item.id)}', 1)">+</button>
                </div>
            </div>`;
    });

    html += '</div><div class="order-footer"><button class="primary-btn" onclick="submitOrder()">确认下单</button></div>';
    cartArea.innerHTML = html;
}

function updateQuantity(encodedId, delta) {
    const id = decodeURIComponent(encodedId);
    const item = localCart.find(i => i.id === id);
    if (item) {
        item.quantity += delta;
        if (item.quantity <= 0) {
            localCart = localCart.filter(i => i.id !== id);
        }
    }
    updateCartBadge();
    renderCart();
}

async function submitOrder() {
    if (!currentUser) {
        showToast('请先选择当前使用者');
        return;
    }

    if (localCart.length === 0) return;

    const orderContent = localCart
        .map(item => `${item.name}x${item.quantity}`)
        .join(', ');

    const btn = document.querySelector('#menu-cart-area .primary-btn');
    if (!btn) return;

    btn.disabled = true;
    btn.textContent = '提交中...';

    try {
        const response = await fetch(`${API_BASE_URL}/api/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                content: orderContent,
                created_by: currentUser
            })
        });

        const data = await response.json().catch(() => ({}));

        if (response.ok) {
            alert(`${currentUser}下单成功！祝用餐愉快 ❤️`);
            localCart = [];
            updateCartBadge();
            renderCart();

            if (data.order?.id) {
                setStoredLastSeenOrderId(data.order.id);
            }

            fetchOrderHistory({ silent: true });
        } else {
            alert(`下单失败：${data.detail || '请稍后重试'}`);
        }
    } catch (err) {
        console.error('Submit order error:', err);
        alert('网络错误，无法连接服务器');
    } finally {
        btn.disabled = false;
        btn.textContent = '确认下单';
    }
}

function maybeNotifyNewOrder(orders, options = {}) {
    if (!currentUser || options.silent) return;
    if (!orders || orders.length === 0) return;

    const latestOrder = orders[0];
    const latestOrderId = Number(latestOrder.id || 0);
    const lastSeenOrderId = getStoredLastSeenOrderId();

    if (latestOrderId <= lastSeenOrderId) {
        return;
    }

    setStoredLastSeenOrderId(latestOrderId);

    if (latestOrder.created_by && latestOrder.created_by !== currentUser) {
        showToast(`${latestOrder.created_by}刚刚下单了：${latestOrder.content}`);
    }
}

async function fetchOrderHistory(options = {}) {
    const historyArea = document.getElementById('order-history-area');
    if (!historyArea) return;

    try {
        const response = await fetch(`${API_BASE_URL}/api/orders?t=${Date.now()}`);
        if (!response.ok) throw new Error('Failed to fetch orders');
        const data = await response.json();

        const orders = Array.isArray(data) ? data : (data.orders || []);
        latestOrders = orders;
        renderOrderHistory(orders);
        maybeNotifyNewOrder(orders, options);
    } catch (err) {
        console.error('Fetch order history error:', err);
        historyArea.innerHTML = '<div class="loading-state">无法加载历史订单</div>';
    }
}

function renderOrderHistory(orders) {
    const historyArea = document.getElementById('order-history-area');

    if (!orders || orders.length === 0) {
        historyArea.innerHTML = '<div class="empty-state">暂无历史订单</div>';
        return;
    }

    const sortedOrders = [...orders].sort((a, b) => {
        const idA = Number(a.id || 0);
        const idB = Number(b.id || 0);
        return idB - idA;
    });

    let html = '';
    sortedOrders.forEach(order => {
        const time = new Date(order.created_at || order.timestamp);
        const timeStr = Number.isNaN(time.getTime()) ? '时间未知' : time.toLocaleString('zh-CN');
        const rawStatus = order.status || '未做';
        const isDone = rawStatus === 'completed' || rawStatus === '已完成';
        const statusClass = isDone ? 'completed' : 'pending';
        const statusText = isDone ? '已完成' : rawStatus;
        const creator = order.created_by || '未知';

        html += `
            <div class="history-order-item">
                <div class="order-header">
                    <span class="order-user-tag">${escapeHtml(creator)}</span>
                    <span class="order-status ${statusClass}">${escapeHtml(statusText)}</span>
                </div>
                <div class="order-content">${escapeHtml(order.content)}</div>
                <div class="order-meta">
                    <span class="order-time">${escapeHtml(timeStr)}</span>
                </div>
            </div>`;
    });

    historyArea.innerHTML = html;
}

function handleImageSelect(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            let width = img.width;
            let height = img.height;
            const maxSide = 500;

            if (width > maxSide || height > maxSide) {
                if (width > height) {
                    height = Math.round((height * maxSide) / width);
                    width = maxSide;
                } else {
                    width = Math.round((width * maxSide) / height);
                    height = maxSide;
                }
            }

            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);

            currentImageBase64 = canvas.toDataURL('image/jpeg', 0.8);

            const preview = document.getElementById('image-preview');
            preview.style.backgroundImage = `url(${currentImageBase64})`;
            preview.textContent = '';
        };
        img.src = event.target.result;
    };
    reader.readAsDataURL(file);
}

async function handleAddDish(e) {
    e.preventDefault();

    const name = document.getElementById('dish-name').value;
    const category = document.getElementById('dish-category').value;
    const description = document.getElementById('dish-desc').value;
    const btn = document.getElementById('save-dish-btn');

    if (!name) return;

    const payload = {
        name: name,
        category: category,
        description: description,
        image_base64: currentImageBase64
    };

    btn.disabled = true;
    btn.textContent = '正在保存...';

    try {
        const response = await fetch(`${API_BASE_URL}/api/dishes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            alert('添加成功！❤️');
            document.getElementById('add-dish-form').reset();
            document.getElementById('image-preview').style.backgroundImage = 'none';
            document.getElementById('image-preview').textContent = '点击选择图片';
            currentImageBase64 = '';
            fetchMenu();
        } else {
            const errorData = await response.json().catch(() => ({}));
            alert(`保存失败: ${errorData.detail || '服务器异常'}`);
        }
    } catch (err) {
        console.error('Save error:', err);
        alert('网络错误，请确保后端服务运行在 ' + API_BASE_URL);
    } finally {
        btn.disabled = false;
        btn.textContent = '保存菜品';
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    const dishImageInput = document.getElementById('dish-image');
    const addDishForm = document.getElementById('add-dish-form');

    if (dishImageInput) dishImageInput.addEventListener('change', handleImageSelect);
    if (addDishForm) addDishForm.addEventListener('submit', handleAddDish);

    restoreCurrentUser();
    fetchMenu();
    fetchOrderHistory({ silent: true });
    renderCart();
    updateCartBadge();
    startOrderPolling();

    console.log('App initialized');
});
