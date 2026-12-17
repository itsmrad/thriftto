export const zeptoId = "b01c94d5-7fa9-4119-b157-5e401def1280";
export const blinkit = {
  response: {
    snippets: [
      {
        data: {
          product_id: "123",
          name: { text: "Sample Milk" },
          brand_name: { text: "Sample" },
          atc_action: { add_to_cart: { cart_item: { unit: "500 ml" } } },
          inventory: 3,
          normal_price: { text: "₹32" },
          mrp: { text: "₹35" },
          eta_tag: { title: { text: "12 mins" } },
          image: { url: "https://cdn.grofers.com/a.png?q=private" },
        },
      },
    ],
  },
};
export const fixtures = {
  blinkit,
  zepto: {
    layout: [
      {
        data: {
          resolver: {
            data: {
              items: [
                {
                  productResponse: {
                    product: { brand: "Sample", name: "Sample Milk" },
                    productVariant: {
                      id: zeptoId,
                      formattedPacksize: "500ml",
                      images: [{ path: "cms/product_variant/milk.png" }],
                    },
                    discountedSellingPrice: 3200,
                    mrp: 3500,
                    outOfStock: false,
                  },
                },
              ],
            },
          },
        },
      },
    ],
  },
  bigbasket: {
    tabs: [
      {
        product_info: {
          products: [
            {
              id: "123",
              desc: "Sample Milk",
              brand: { name: "Sample" },
              w: "500 ml",
              pricing: { discount: { prim_price: { sp: "32.00" }, mrp: "35" } },
              availability: { avail_status: "001" },
              images: [{ m: "https://www.bbassets.com/milk.jpg" }],
            },
          ],
        },
      },
    ],
  },
  jiomart: {
    items: [
      {
        uid: 123,
        name: "Sample Milk 500 ml",
        brand: { name: "Sample" },
        price: {
          effective: { min: 32, max: 32 },
          marked: { min: 35, max: 35 },
        },
        in_stock_variant: true,
        medias: [
          {
            url: "https://cdn1.jiomartjcp.com/v2/catalog-cloud/jiomar/original/images/othe/milk.jpg",
          },
        ],
      },
    ],
  },
};
