FROM python:3.12-slim
RUN pip install --no-cache-dir pymysql==1.1.1 pyarrow==18.1.0
COPY load.py /app/load.py
WORKDIR /app
CMD ["python", "-u", "load.py"]
