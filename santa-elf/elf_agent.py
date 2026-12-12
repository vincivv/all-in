"""Santa's Shopping Elf: the starter project from the hackathon doc.

One agent, one job: turn a wish into a bought present.
Every secret comes from a 1Password Environment at run time. There is no .env file.

    op run --environment <environmentID> -- python elf_agent.py "A cozy jacket for my brother, under $60"
"""
import json
import os
import sys
from datetime import date

import requests
from openai import OpenAI

STORE = "https://fakestoreapi.com"
MODEL = os.environ.get("XAI_MODEL", "grok-4.7")
NEEDED = ["XAI_API_KEY", "FAKESTORE_USERNAME", "FAKESTORE_PASSWORD", "CARD_NUMBER", "SHIP_NAME", "SHIP_ADDRESS"]
SECRET_NAMES = ["XAI_API_KEY", "FAKESTORE_PASSWORD", "CARD_NUMBER", "CARD_CVV"]


def redact(text):
    """Never let a secret value reach the screen or the model."""
    text = str(text)
    for name in SECRET_NAMES:
        value = os.environ.get(name, "")
        for form in {value, value.replace(" ", "")}:
            if len(form) >= 3:
                text = text.replace(form, "[hidden]")
    return text


def search_gifts(query="", max_price=None):
    products = requests.get(f"{STORE}/products", timeout=20).json()
    words = [word for word in query.lower().split() if len(word) > 2]
    found = []
    for product in products:
        if max_price is not None and product["price"] > float(max_price):
            continue
        text = f"{product['title']} {product['category']} {product['description']}".lower()
        score = sum(word in text for word in words)
        if score or not words:
            found.append((score, product))
    found.sort(key=lambda pair: (-pair[0], pair[1]["price"]))
    return [{"id": p["id"], "title": p["title"], "price": p["price"], "category": p["category"]}
            for _, p in found[:8]]


def buy_present(product_id, budget):
    product = requests.get(f"{STORE}/products/{int(product_id)}", timeout=20).json()
    if product["price"] > float(budget):
        return {"error": f"{product['title']} costs ${product['price']}, over the ${budget} budget. Not bought."}
    login = requests.post(f"{STORE}/auth/login", timeout=20, json={
        "username": os.environ["FAKESTORE_USERNAME"], "password": os.environ["FAKESTORE_PASSWORD"]})
    if login.status_code >= 300:
        return {"error": f"store login failed ({login.status_code})"}
    order = requests.post(f"{STORE}/carts", timeout=20, json={
        "userId": 1, "date": date.today().isoformat(),
        "products": [{"productId": product["id"], "quantity": 1}]}).json()
    return {
        "order_id": order.get("id"), "title": product["title"], "price": product["price"],
        "paid_with": "card ending " + os.environ["CARD_NUMBER"].replace(" ", "")[-4:],
        "ship_to": os.environ["SHIP_NAME"],
    }


TOOLS = [
    {"type": "function", "function": {
        "name": "search_gifts", "description": "Search the store. Returns up to 8 products with id, title, price, category.",
        "parameters": {"type": "object", "properties": {
            "query": {"type": "string", "description": "A few plain words, e.g. 'jacket men'"},
            "max_price": {"type": "number"}}, "required": ["query"]}}},
    {"type": "function", "function": {
        "name": "buy_present", "description": "Buy one product. Refuses if the price is over the budget.",
        "parameters": {"type": "object", "properties": {
            "product_id": {"type": "integer"}, "budget": {"type": "number", "description": "The wish's budget in dollars"}},
            "required": ["product_id", "budget"]}}},
]
RULES = (
    "You are Santa's Shopping Elf. Turn the wish into exactly one bought present. "
    "Search first, pick the best match that fits the budget, then buy it once. "
    "If nothing fits, say so and buy nothing. You never see passwords or card numbers; the tools handle them. "
    "Finish with a two-line receipt: what you bought and why, then the order id and price."
)


def main():
    missing = [name for name in NEEDED if not os.environ.get(name)]
    if missing or len(sys.argv) < 2:
        print("The elf has no keys to the workshop. Run it through 1Password:")
        print('  op run --environment <environmentID> -- python elf_agent.py "A cozy jacket for my brother, under $60"')
        if missing:
            print("Missing:", ", ".join(missing))
        sys.exit(1)
    wish = sys.argv[1]
    client = OpenAI(api_key=os.environ["XAI_API_KEY"], base_url="https://api.x.ai/v1")
    messages = [{"role": "system", "content": RULES}, {"role": "user", "content": wish}]
    print(f"Wish: {wish}")
    for _ in range(8):
        reply = client.chat.completions.create(model=MODEL, messages=messages, tools=TOOLS).choices[0].message
        if not reply.tool_calls:
            print(redact(reply.content))
            return
        messages.append(reply)
        for call in reply.tool_calls:
            args = json.loads(call.function.arguments or "{}")
            try:
                result = {"search_gifts": search_gifts, "buy_present": buy_present}[call.function.name](**args)
            except Exception as problem:  # the model gets the error and can try again
                result = {"error": redact(problem)}
            print(f"  elf used {call.function.name}({redact(json.dumps(args))})")
            messages.append({"role": "tool", "tool_call_id": call.id, "content": redact(json.dumps(result))})
    print("The elf ran out of steps without finishing.")


if __name__ == "__main__":
    main()
