/* BarberShop — Microsoft SQL Server
   Выполнить в SQL Server Management Studio.
*/
IF DB_ID(N'BarberShop') IS NULL
    CREATE DATABASE BarberShop;
GO
USE BarberShop;
GO

IF OBJECT_ID(N'dbo.Orders', N'U') IS NOT NULL DROP TABLE dbo.Orders;
IF OBJECT_ID(N'dbo.Services', N'U') IS NOT NULL DROP TABLE dbo.Services;
IF OBJECT_ID(N'dbo.Statuses', N'U') IS NOT NULL DROP TABLE dbo.Statuses;
IF OBJECT_ID(N'dbo.Categories', N'U') IS NOT NULL DROP TABLE dbo.Categories;
GO

CREATE TABLE dbo.Categories (
    CategoryID INT IDENTITY(1,1) PRIMARY KEY,
    CategoryName NVARCHAR(100) NOT NULL UNIQUE
);
GO
CREATE TABLE dbo.Services (
    ServiceID INT IDENTITY(1,1) PRIMARY KEY,
    CategoryID INT NOT NULL,
    Title NVARCHAR(150) NOT NULL,
    Description NVARCHAR(500) NULL,
    Price DECIMAL(10,2) NOT NULL CHECK (Price >= 0),
    ImageURL NVARCHAR(255) NULL,
    DurationMinutes INT NOT NULL CONSTRAINT DF_Services_Duration DEFAULT 60
        CHECK (DurationMinutes > 0),
    CONSTRAINT FK_Services_Categories FOREIGN KEY (CategoryID)
        REFERENCES dbo.Categories(CategoryID)
);
GO
CREATE TABLE dbo.Statuses (
    StatusID INT IDENTITY(1,1) PRIMARY KEY,
    StatusName NVARCHAR(50) NOT NULL UNIQUE,
    StatusCode NVARCHAR(20) NOT NULL UNIQUE
);
GO
CREATE TABLE dbo.Orders (
    OrderID INT IDENTITY(1,1) PRIMARY KEY,
    ServiceID INT NOT NULL,
    StatusID INT NOT NULL CONSTRAINT DF_Orders_Status DEFAULT 1,
    ClientName NVARCHAR(100) NOT NULL,
    ClientPhone VARCHAR(20) NOT NULL
        CONSTRAINT CK_Orders_Phone CHECK (ClientPhone LIKE '+[1-9]%'
            AND SUBSTRING(ClientPhone, 2, 19) NOT LIKE '%[^0-9]%'
            AND LEN(ClientPhone) BETWEEN 11 AND 16),
    OrderDate DATETIME NOT NULL,
    Comment NVARCHAR(500) NULL,
    CreatedAt DATETIME NOT NULL CONSTRAINT DF_Orders_CreatedAt DEFAULT GETDATE(),
    CONSTRAINT FK_Orders_Services FOREIGN KEY (ServiceID) REFERENCES dbo.Services(ServiceID),
    CONSTRAINT FK_Orders_Statuses FOREIGN KEY (StatusID) REFERENCES dbo.Statuses(StatusID)
);
GO

INSERT INTO dbo.Categories(CategoryName) VALUES
(N'Стрижки'), (N'Борода'), (N'Уход');

INSERT INTO dbo.Statuses(StatusName, StatusCode) VALUES
(N'Новая', N'new'), (N'Подтверждена', N'confirmed'),
(N'Выполнена', N'done'), (N'Отменена', N'canceled');

INSERT INTO dbo.Services(CategoryID, Title, Description, Price, ImageURL, DurationMinutes) VALUES
(1, N'Классическая стрижка', N'Стрижка ножницами и машинкой, мытьё головы.', 1800, N'res/service1.webp', 60),
(1, N'Стрижка под машинку', N'Одна насадка, чёткие линии и контур.', 1200, N'res/service2.webp', 30),
(2, N'Моделирование бороды', N'Придание формы, контур, уход маслом.', 1200, N'res/service3.webp', 30),
(2, N'Королевское бритьё', N'Горячее полотенце, опасная бритва.', 1600, N'res/service4.webp', 45),
(3, N'Укладка', N'Профессиональная укладка с текстурирующими средствами.', 800, N'res/service5.webp', 30),
(3, N'Уход за кожей лица', N'Очищение, маска, увлажнение.', 1500, N'res/service6.webp', 60);
GO

INSERT INTO dbo.Orders(ServiceID, StatusID, ClientName, ClientPhone, OrderDate, Comment) VALUES
(1, 1, N'Алексей', '+79990000001', '2026-12-20T12:00:00', N'Тестовая заявка'),
(2, 2, N'Дмитрий', '+79990000002', '2026-12-21T13:30:00', N''),
(3, 3, N'Сергей', '+79990000003', '2026-12-22T15:00:00', N'Подровнять контур'),
(4, 4, N'Михаил', '+79990000004', '2026-12-23T16:00:00', N'Пример отменённой записи'),
(5, 1, N'Андрей', '+79990000005', '2026-12-24T11:00:00', N'');
GO

 --Все заявки с названиями услуг и статусами:
 --SELECT o.OrderID, s.Title, o.ClientName, o.ClientPhone, o.OrderDate,
 --       st.StatusName, o.Comment, o.CreatedAt
 --FROM dbo.Orders o
 --INNER JOIN dbo.Services s ON s.ServiceID = o.ServiceID
 --INNER JOIN dbo.Statuses st ON st.StatusID = o.StatusID;

-- Услуги выбранной категории:
-- SELECT s.* FROM dbo.Services s WHERE s.CategoryID = 1;


INSERT INTO dbo.Services(CategoryID, Title, Description, Price, ImageURL)
VALUES (1, N'Детская стрижка', N'Для мальчиков до 12 лет.', 1000, N'res/service2.webp');

delete from dbo.Services
where ServiceID = 8;

select * from dbo.Services;

