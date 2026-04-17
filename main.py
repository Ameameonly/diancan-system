from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import sqlite3
import urllib.parse
import urllib.request

app = FastAPI()

SERVERCHAN_API_URL_TEMPLATE = "https://{uid}.push.ft07.com/send/{sendkey}.send"
USER_SERVERCHAN_CONFIG = {
    "杨先生": {
        "uid": "19835",
        "sendkey": "sctp19835tcdve3kgbagcufswpqukpw1",
    },
    "颜女士": {
        "uid": "19915",
        "sendkey": "sctp19915tndi84kn93dascbemyyyxa4",
    },
}

# 配置 CORS跨域，允许前端网页访问这个后端
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # 开发阶段允许所有来源
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db_connection():
    conn = sqlite3.connect('couple_menu.db')
    conn.row_factory = sqlite3.Row
    return conn


# --- 数据库初始化 ---
def init_db():
    conn = sqlite3.connect('couple_menu.db')
    cursor = conn.cursor()

    cursor.execute('''
        CREATE TABLE IF NOT EXISTS dishes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT DEFAULT '未分类',
            description TEXT,
            image_base64 TEXT
        )
    ''')

    cursor.execute("PRAGMA table_info(dishes)")
    dish_columns = [row[1] for row in cursor.fetchall()]
    if 'category' not in dish_columns:
        cursor.execute("ALTER TABLE dishes ADD COLUMN category TEXT DEFAULT '未分类'")

    cursor.execute("UPDATE dishes SET category = '未分类' WHERE category IS NULL OR category = ''")

    cursor.execute('''
        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content TEXT NOT NULL,
            status TEXT DEFAULT '未做',
            created_by TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    cursor.execute("PRAGMA table_info(orders)")
    order_columns = [row[1] for row in cursor.fetchall()]
    if 'created_by' not in order_columns:
        cursor.execute("ALTER TABLE orders ADD COLUMN created_by TEXT DEFAULT ''")

    cursor.execute("UPDATE orders SET created_by = '' WHERE created_by IS NULL")

    conn.commit()
    conn.close()


init_db()  # 启动时执行建表


# --- 数据模型定义 (用于接收前端数据) ---
class Dish(BaseModel):
    name: str
    category: str = "未分类"
    description: str = ""
    image_base64: str = ""


class Order(BaseModel):
    content: str
    created_by: str


# --- 工具函数 ---
def normalize_user_name(name: str) -> str:
    user_name = (name or '').strip()
    if user_name not in USER_SERVERCHAN_CONFIG:
        raise HTTPException(status_code=400, detail='无效的下单用户')
    return user_name



def get_recipient_name(sender_name: str):
    for user_name in USER_SERVERCHAN_CONFIG:
        if user_name != sender_name:
            return user_name
    return None



def send_serverchan_notification(sender_name: str, order_content: str):
    recipient_name = get_recipient_name(sender_name)
    if not recipient_name:
        return

    recipient_config = USER_SERVERCHAN_CONFIG.get(recipient_name, {})
    uid = str(recipient_config.get('uid', '')).strip()
    sendkey = str(recipient_config.get('sendkey', '')).strip()
    if not uid or not sendkey:
        print(f'Server酱未配置 {recipient_name} 的 uid/sendkey，跳过通知')
        return

    api_url = SERVERCHAN_API_URL_TEMPLATE.format(uid=uid, sendkey=sendkey)
    payload = urllib.parse.urlencode({
        'title': f'{sender_name} 刚刚下单了',
        'desp': (
            '### 新订单提醒\n\n'
            f'- 下单人：{sender_name}\n'
            f'- 菜品：{order_content}\n'
            f'- 收件人：{recipient_name}'
        )
    }).encode('utf-8')

    request = urllib.request.Request(
        api_url,
        data=payload,
        headers={
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0 Safari/537.36',
            'Accept': 'application/json, text/plain, */*',
        },
        method='POST'
    )

    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            response.read()
    except Exception as exc:
        print(f'Server酱通知发送失败: {exc}')


# --- API 接口 ---
@app.post("/api/dishes")
def add_dish(dish: Dish):
    """保存新菜品 (厨房功能)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        'INSERT INTO dishes (name, category, description, image_base64) VALUES (?, ?, ?, ?)',
        (dish.name, dish.category or '未分类', dish.description, dish.image_base64)
    )
    conn.commit()
    conn.close()
    return {"message": "菜品添加成功"}


@app.get("/api/dishes")
def get_dishes():
    """获取所有菜品 (菜单功能)"""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT * FROM dishes ORDER BY id DESC')
    dishes = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return {"dishes": dishes}


@app.post("/api/orders")
def add_order(order: Order):
    """提交点菜订单"""
    sender_name = normalize_user_name(order.created_by)
    order_content = (order.content or '').strip()
    if not order_content:
        raise HTTPException(status_code=400, detail='订单内容不能为空')

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        'INSERT INTO orders (content, created_by) VALUES (?, ?)',
        (order_content, sender_name)
    )
    order_id = cursor.lastrowid
    conn.commit()

    cursor.execute('SELECT * FROM orders WHERE id = ?', (order_id,))
    saved_order = cursor.fetchone()
    conn.close()

    send_serverchan_notification(sender_name, order_content)

    return {
        "message": "下单成功",
        "order": dict(saved_order) if saved_order else None,
    }


@app.get("/api/orders")
def get_orders():
    """获取历史订单"""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT * FROM orders ORDER BY id DESC LIMIT 10')
    orders = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return {"orders": orders}
