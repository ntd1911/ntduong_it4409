// Lấy các phần tử DOM cần thiết dựa trên bảng đặc tả
const oTimKiem = document.getElementById('o-tim-kiem'); //[cite: 5]
const list = document.getElementById('list'); //[cite: 5]
const boDem = document.getElementById('bo-dem'); //[cite: 5]
const khongThay = document.getElementById('khong-thay'); //[cite: 5]
const tinTieuDe = document.getElementById('tin-tieu-de'); //[cite: 5]
const tinNoiDung = document.getElementById('tin-noi-dung'); //[cite: 5]
const nutDang = document.getElementById('nut-dang'); //[cite: 5]
const baoLoi = document.getElementById('bao-loi'); //[cite: 5]

// F1. Hàm cập nhật bộ đếm "Đang hiển thị x/y tin"
function capNhatBoDem() {
    const dsTin = list.querySelectorAll('li');
    const tongSoTin = dsTin.length;
    let soTinHienThi = 0;
    
    dsTin.forEach(tin => {
        if (!tin.classList.contains('an')) {
            soTinHienThi++;
        }
    });
    
    boDem.textContent = `Đang hiển thị ${soTinHienThi}/${tongSoTin} tin`;
}

// Khởi chạy bộ đếm lần đầu khi tải trang
capNhatBoDem();

// F2 + F3. Lọc tin khi gõ vào #o-tim-kiem (sự kiện keyup) và thông báo #khong-thay
function locTin() {
    const tuKhoa = oTimKiem.value;
    const tuKhoaThuong = tuKhoa.toLowerCase();
    const dsTin = list.querySelectorAll('li');
    let coTinKhop = false;

    dsTin.forEach(tin => {
        const tieuDe = tin.querySelector('h3').textContent.toLowerCase();
        const noiDung = tin.querySelector('p').textContent.toLowerCase();

        // Kiểm tra khớp từ khoá (không phân biệt hoa thường)
        if (tuKhoaThuong === "" || tieuDe.includes(tuKhoaThuong) || noiDung.includes(tuKhoaThuong)) {
            tin.classList.remove('an');
            coTinKhop = true;
        } else {
            tin.classList.add('an');
        }
    });

    // Thông báo không tìm thấy
    if (!coTinKhop && tuKhoa !== "") {
        khongThay.classList.remove('an');
        khongThay.textContent = `Không tìm thấy tin nào cho "${tuKhoa}"`;
    } else {
        khongThay.classList.add('an');
    }

    capNhatBoDem();
}

oTimKiem.addEventListener('keyup', locTin);

// F4. Nút "Read more >>" / "Thu gọn <<" — MỘT trình lắng nghe đặt trên #list
list.addEventListener('click', (e) => {
    if (e.target.classList.contains('more')) {
        const nut = e.target;
        const doanVan = nut.parentElement.querySelector('p');

        // Bật/tắt lớp day-du và đổi chữ trên nút
        if (doanVan.classList.contains('day-du')) {
            doanVan.classList.remove('day-du');
            nut.textContent = "Read more >>";
        } else {
            doanVan.classList.add('day-du');
            nut.textContent = "Thu gọn <<";
        }
    }
});

// F5. Nút #nut-dang: kiểm tra dữ liệu, tạo <li> mới, chèn vào đầu #list
nutDang.addEventListener('click', () => {
    const tieuDe = tinTieuDe.value.trim();
    const noiDung = tinNoiDung.value.trim();

    // Kiểm tra dữ liệu rỗng
    if (tieuDe === "" || noiDung === "") {
        baoLoi.textContent = "Vui lòng nhập đủ tiêu đề và nội dung.";
        return;
    }

    // Xóa báo lỗi nếu dữ liệu hợp lệ
    baoLoi.textContent = "";

    // Tạo phần tử <li> mới và các thẻ con
    const liMoi = document.createElement('li');

    const spanTime = document.createElement('span');
    spanTime.className = 'time';
    // Lấy ngày hôm nay từ hàm ho-tro.js (hoặc fallback mặc định)
    spanTime.textContent = typeof homNay === 'function' ? homNay() : new Date().toLocaleDateString('vi-VN');

    const h3 = document.createElement('h3');
    h3.textContent = tieuDe; // textContent tự động chống XSS và hiện nguyên văn

    const p = document.createElement('p');
    p.textContent = noiDung; 

    const btnMore = document.createElement('button');
    btnMore.type = 'button';
    btnMore.className = 'more';
    btnMore.textContent = 'Read more >>';

    // Ráp các thẻ con vào <li>
    liMoi.append(spanTime, h3, p, btnMore);

    // Chèn vào đầu danh sách
    list.prepend(liMoi);

    // Xoá trắng ô nhập
    tinTieuDe.value = "";
    tinNoiDung.value = "";

    // Gọi lại hàm lọc tin để áp dụng bộ lọc ngay lập tức cho tin mới đăng
    locTin();
});