import os
from dotenv import load_dotenv
load_dotenv()


from google import genai
from google.genai import types

API_KEY = os.getenv("GEMINI_API_KEY")


with open('image.png', 'rb') as f:
      image_bytes = f.read()

# The client gets the API key from the environment variable `GEMINI_API_KEY`.
client = genai.Client(api_key=API_KEY)

response = client.models.generate_content(
    model='gemma-4-26b-a4b-it',
    contents=[
      types.Part.from_bytes(
        data=image_bytes,
        mime_type='image/png',
      ),
      "You are an OCR extraction agent. Read the receipt image and return only valid JSON.Do not include markdown, code fences, or commentary. Use null when a value cannot be found. The JSON shape must be: {supermarket_name: string|null, currency: string|null, items: [{item: string, price: string}], total: string|null, date: string|null}. Extract the supermarket name, currency, items with prices, total, and date from this receipt image. Return only JSON."
    ]
  )

print(response.text)