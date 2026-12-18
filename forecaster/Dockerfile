# The forecaster: a small Python program around Metaculus's forecasting-tools (it needs Python 3.11 or newer).
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./
ENTRYPOINT ["python", "forecast.py"]
