from __future__ import annotations

import hmac
from datetime import date

import pandas as pd
import plotly.express as px
import streamlit as st
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from streamlit.errors import StreamlitSecretNotFoundError


CATEGORIES = [
    "Lab gear",
    "Tech & gadgets",
    "Project components",
    "Hostel & transit",
    "Study & leisure",
    "Other",
]
YEARS = ["1st year", "2nd year", "3rd year", "4th year"]
STATUSES = ["active", "reserved", "sold", "pending", "accepted", "rejected", "approved", "declined", "closed", "cancelled"]


def get_secrets():
    try:
        secrets = st.secrets
        secrets.get("ADMIN_PASSWORD")
        return secrets
    except StreamlitSecretNotFoundError:
        return None


def mask_email(email: str | None) -> str:
    if not email or "@" not in email:
        return ""
    local, domain = email.split("@", 1)
    return f"{local[:1]}***@{domain}"


def authenticate_admin(secrets) -> bool:
    if secrets is None or not secrets.get("ADMIN_PASSWORD"):
        st.error("Configure ADMIN_PASSWORD in Streamlit secrets before using the dashboard.")
        return False
    if st.session_state.get("admin_authenticated"):
        return True

    password = st.text_input("Admin password", type="password")
    if st.button("Sign in", type="primary"):
        if hmac.compare_digest(password, str(secrets["ADMIN_PASSWORD"])):
            st.session_state["admin_authenticated"] = True
            st.rerun()
        else:
            st.error("Incorrect admin password.")
    return False


@st.cache_resource
def mongo_client(uri: str) -> MongoClient:
    return MongoClient(uri, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)


def display_name(user: dict | None) -> str:
    return user.get("name", "") if user else ""


def display_year(user: dict | None) -> str:
    return user.get("year", "") if user else ""


def load_dashboard_data(database) -> dict[str, pd.DataFrame]:
    user_docs = list(database.users.find(
        {},
        {"name": 1, "email": 1, "year": 1, "branch": 1, "createdAt": 1},
    ))
    user_by_id = {str(user["_id"]): user for user in user_docs}
    users = pd.DataFrame([
        {
            "name": user.get("name", ""),
            "email": mask_email(user.get("email")),
            "year": user.get("year", ""),
            "branch": user.get("branch", ""),
            "createdAt": user.get("createdAt"),
        }
        for user in user_docs
    ], columns=["name", "email", "year", "branch", "createdAt"])

    listing_docs = list(database.listings.find(
        {},
        {"sellerId": 1, "item": 1, "category": 1, "price": 1, "status": 1, "createdAt": 1},
    ))
    sale_docs = list(database.sales.find(
        {},
        {
            "listingId": 1, "item": 1, "category": 1, "price": 1, "sellerId": 1,
            "sellerName": 1, "sellerYear": 1, "buyerId": 1, "buyerName": 1,
            "buyerYear": 1, "soldAt": 1,
        },
    ))
    listing_by_id = {str(listing["_id"]): listing for listing in listing_docs}
    sale_by_listing_id = {str(sale["listingId"]): sale for sale in sale_docs}

    listings = pd.DataFrame([
        {
            "item": listing.get("item", ""),
            "category": listing.get("category", ""),
            "seller": display_name(user_by_id.get(str(listing.get("sellerId")))),
            "year": display_year(user_by_id.get(str(listing.get("sellerId")))),
            "price": listing.get("price", 0),
            "status": listing.get("status", ""),
            "createdAt": listing.get("createdAt"),
        }
        for listing in listing_docs
    ], columns=["item", "category", "seller", "year", "price", "status", "createdAt"])

    buy_docs = list(database.buyRequests.find(
        {},
        {"listingId": 1, "buyerId": 1, "sellerId": 1, "status": 1, "createdAt": 1},
    ))
    buy_requests = pd.DataFrame([
        {
            "item": listing_by_id.get(str(request.get("listingId")), {}).get("item")
            or sale_by_listing_id.get(str(request.get("listingId")), {}).get("item", "Listing removed"),
            "category": listing_by_id.get(str(request.get("listingId")), {}).get("category")
            or sale_by_listing_id.get(str(request.get("listingId")), {}).get("category", ""),
            "buyer": display_name(user_by_id.get(str(request.get("buyerId")))),
            "buyerYear": display_year(user_by_id.get(str(request.get("buyerId")))),
            "seller": display_name(user_by_id.get(str(request.get("sellerId")))),
            "sellerYear": display_year(user_by_id.get(str(request.get("sellerId")))),
            "status": request.get("status", ""),
            "createdAt": request.get("createdAt"),
        }
        for request in buy_docs
    ], columns=["item", "category", "buyer", "buyerYear", "seller", "sellerYear", "status", "createdAt"])

    borrow_docs = list(database.borrowPosts.find(
        {},
        {"userId": 1, "type": 1, "item": 1, "date": 1, "fromTime": 1, "toTime": 1, "status": 1, "createdAt": 1},
    ))
    borrow_posts = pd.DataFrame([
        {
            "item": post.get("item", ""),
            "type": post.get("type", ""),
            "user": display_name(user_by_id.get(str(post.get("userId")))),
            "year": display_year(user_by_id.get(str(post.get("userId")))),
            "date": post.get("date", ""),
            "fromTime": post.get("fromTime", ""),
            "toTime": post.get("toTime", ""),
            "status": post.get("status", ""),
            "createdAt": post.get("createdAt"),
        }
        for post in borrow_docs
    ], columns=["item", "type", "user", "year", "date", "fromTime", "toTime", "status", "createdAt"])

    sales = pd.DataFrame([
        {
            "item": sale.get("item", ""),
            "category": sale.get("category", ""),
            "price": sale.get("price", 0),
            "seller": sale.get("sellerName", ""),
            "sellerYear": sale.get("sellerYear", ""),
            "buyer": sale.get("buyerName", ""),
            "buyerYear": sale.get("buyerYear", ""),
            "status": "sold",
            "soldAt": sale.get("soldAt"),
        }
        for sale in sale_docs
    ], columns=["item", "category", "price", "seller", "sellerYear", "buyer", "buyerYear", "status", "soldAt"])

    return {
        "Users": users,
        "Listings": listings,
        "Buy requests": buy_requests,
        "Borrow posts": borrow_posts,
        "Sales": sales,
    }


def filter_table(
    frame: pd.DataFrame,
    start: date,
    end: date,
    categories: list[str],
    years: list[str],
    statuses: list[str],
    search: str,
) -> pd.DataFrame:
    filtered = frame.copy()
    date_column = next((name for name in ("createdAt", "soldAt") if name in filtered.columns), None)
    if date_column and not filtered.empty:
        timestamps = pd.to_datetime(filtered[date_column], errors="coerce", utc=True)
        day_values = timestamps.dt.date
        filtered = filtered.loc[day_values.between(start, end)].copy()
    if categories and "category" in filtered.columns:
        filtered = filtered.loc[filtered["category"].isin(categories)]
    if years:
        year_columns = [column for column in ("year", "buyerYear", "sellerYear") if column in filtered.columns]
        if year_columns:
            matches = pd.concat([filtered[column].isin(years) for column in year_columns], axis=1).any(axis=1)
            filtered = filtered.loc[matches]
    if statuses and "status" in filtered.columns:
        filtered = filtered.loc[filtered["status"].isin(statuses)]
    if search.strip() and not filtered.empty:
        searchable = filtered.astype(str).apply(lambda column: column.str.contains(search.strip(), case=False, na=False))
        filtered = filtered.loc[searchable.any(axis=1)]
    return filtered.reset_index(drop=True)


def render_chart(frame: pd.DataFrame, title: str, builder) -> None:
    if frame.empty:
        st.info(f"No {title.lower()} data matches the selected filters.")
    else:
        st.plotly_chart(builder(frame), use_container_width=True)


def main() -> None:
    st.set_page_config(page_title="Pass It On Admin", page_icon="♻️", layout="wide")
    secrets = get_secrets()
    if not st.session_state.get("admin_authenticated"):
        st.title("Admin sign-in")
    if not authenticate_admin(secrets):
        st.stop()

    uri = secrets.get("MONGODB_URI")
    database_name = secrets.get("MONGODB_DB")
    if not uri or not database_name:
        st.error("Configure MONGODB_URI and MONGODB_DB in Streamlit secrets.")
        st.stop()

    try:
        client = mongo_client(str(uri))
        database = client[str(database_name)]
        database.command("ping")
        data = load_dashboard_data(database)
    except PyMongoError as error:
        st.error(f"Could not connect to MongoDB: {error}")
        st.stop()

    st.title("Pass It On dashboard")
    st.sidebar.header("Filters")
    if st.sidebar.button("Refresh data"):
        st.rerun()
    date_range = st.sidebar.date_input(
        "Date range",
        value=(date(2000, 1, 1), date.today()),
    )
    if date_range is None:
        start, end = date(2000, 1, 1), date.today()
    elif isinstance(date_range, tuple):
        start = date_range[0] if date_range and date_range[0] else date(2000, 1, 1)
        end = date_range[1] if len(date_range) > 1 and date_range[1] else date.today()
    else:
        start = end = date_range
    categories = st.sidebar.multiselect("Category", CATEGORIES, default=CATEGORIES)
    years = st.sidebar.multiselect("Year", YEARS, default=YEARS)
    statuses = st.sidebar.multiselect("Status", STATUSES, default=STATUSES)
    search = st.sidebar.text_input("Search")
    filtered = {
        name: filter_table(frame, start, end, categories, years, statuses, search)
        for name, frame in data.items()
    }

    overview, charts, tables = st.tabs(["Overview", "Charts", "Tables"])
    with overview:
        active = filtered["Listings"].loc[filtered["Listings"]["status"] == "active"]
        open_posts = filtered["Borrow posts"].loc[filtered["Borrow posts"]["status"] == "active"]
        sold = filtered["Sales"]
        free = sold.loc[sold["price"] == 0]
        metrics = st.columns(5)
        metrics[0].metric("Total users", len(filtered["Users"]))
        metrics[1].metric("Active listings", len(active))
        metrics[2].metric("Items sold", len(sold))
        metrics[3].metric("Free items given away", len(free))
        metrics[4].metric("Open borrow posts", len(open_posts))

    with charts:
        render_chart(
            filtered["Listings"],
            "listings by category",
            lambda frame: px.histogram(frame, x="category", color="category", title="Listings by category"),
        )
        sales_chart_data = filtered["Sales"].copy()
        if not sales_chart_data.empty:
            sales_chart_data["soldAt"] = pd.to_datetime(sales_chart_data["soldAt"], errors="coerce", utc=True)
            sales_chart_data = sales_chart_data.dropna(subset=["soldAt"])
            sales_chart_data = sales_chart_data.groupby(sales_chart_data["soldAt"].dt.date, as_index=False).size()
            sales_chart_data = sales_chart_data.rename(columns={"soldAt": "date", "size": "sales"})
        render_chart(
            sales_chart_data,
            "sales over time",
            lambda frame: px.line(frame, x="date", y="sales", markers=True, title="Sales over time"),
        )
        render_chart(
            filtered["Listings"],
            "price distribution",
            lambda frame: px.histogram(frame, x="price", nbins=20, title="Listing price distribution"),
        )
        user_chart_data = filtered["Users"].groupby(["year", "branch"], dropna=False).size().reset_index(name="users")
        render_chart(
            user_chart_data,
            "users by year and branch",
            lambda frame: px.bar(frame, x="year", y="users", color="branch", barmode="group", title="Users by year and branch"),
        )

    with tables:
        table_name = st.selectbox("Table", list(filtered))
        frame = filtered[table_name]
        st.dataframe(frame, use_container_width=True, hide_index=True)
        st.download_button(
            "Download filtered CSV",
            data=frame.to_csv(index=False).encode("utf-8"),
            file_name=f"{table_name.lower().replace(' ', '-')}.csv",
            mime="text/csv",
        )


if __name__ == "__main__":
    main()
